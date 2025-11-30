/**
 * CloudLayer - Mapbox GL JS 自定义 Three.js 云雾图层
 * 基于 Three.js Points 粒子系统和自定义 Shader 实现
 */
import * as THREE from 'three';

/**
 * CloudLayer - 使用 RawShaderMaterial 避免注入冲突
 */

// helper: 计算 1 米 在 MercatorCoordinate 单位中的长度（基于某次 fromLngLat 返回的 merc）
function merc_meter_in_map_units(mbgl, merc) {
    // MercatorCoordinate 提供的方法：meterInMercatorCoordinateUnits()
    // 但在某些旧版本里没有直接方法，则可用距离两个相差 1 米 的点得到近似值。
    if (typeof merc.meterInMercatorCoordinateUnits === 'function') {
        return merc.meterInMercatorCoordinateUnits();
    }
    // Fallback: 计算经度方向 1 米 的 merc 单位（近似）
    // 在多数环境 merc.meterInMercatorCoordinateUnits() 是可用的，fallback 可省略或扩展为更精确计算
    console.warn('使用 fallback 计算米到 mercator 单位的换算，建议升级 mapbox-gl 以使用 merc.meterInMercatorCoordinateUnits()');
    const deltaLat = 1e-6;
    const p1 = mbgl.MercatorCoordinate.fromLngLat([merc.longitude || 0, merc.latitude || 0], 0);
    const p2 = mbgl.MercatorCoordinate.fromLngLat([merc.longitude || 0, (merc.latitude || 0) + deltaLat], 0);
    const dy = Math.abs(p2.y - p1.y);
    // 根据地球周长近似1度对应米数，但这里仅为 fallback 示例
    return dy / (deltaLat * 111320);
}

const target = {
    lngLat: [121.0, 23.7],
    altitude: 500 // 相对于海平面的高度（米），若想放高一些则设置 >0
};

const lng = 121.0;
const lat = 23.7;
const altitudeMeters = 200; // 海拔（米）
const cubeSideMeters = 200; // 立方体边长（米）

class CloudLayer {
    constructor(options = {}) {
        this.id = 'clouds';
        this.type = 'custom';
        this.renderingMode = '3d';

        // 防御性初始化
        this.particleCount = Math.max(100, options.particleCount || 5000);
        this.bounds = options.bounds && Array.isArray(options.bounds) && options.bounds.length >= 2
            ? options.bounds
            : [[-180, -85], [180, 85]];
        this.maxHeight = options.maxHeight || 5000;
        this.opacity = Math.max(0.1, Math.min(1, options.opacity || 1.0));
        this.animationEnabled = true;

        // Three.js 对象
        this.camera = null;
        this.scene = null;
        this.renderer = null;
        this.cloudParticles = null;
        this.clock = new THREE.Clock();

        // =========== 极简着色器（WebGL 1.0 最稳定格式） ===========
        // 顶点着色器 - 使用 RawShaderMaterial，需声明全部 attribute
        this.vertexShader = `
            precision highp float;
            
            uniform mat4 projectionMatrix;
            uniform mat4 modelViewMatrix;
            uniform float u_time;
            uniform float u_pixelRatio;
            
            attribute vec3 position;
            attribute vec3 velocity;
            attribute float life;
            attribute float size;
            
            varying float vLife;
            varying vec3 vPos;
            
            void main() {
                vLife = life;
                vPos = position;
                
                // 简化动画：时间 * 速度
                float t = u_time * 0.1;
                vec3 pos = position + velocity * t * 500.0;
                // 确保在视野内
                pos.y = max(pos.y, 500.0); // 最小高度500米
                // 生命周期缩放
                float lifeScale = life * 0.8 + 0.2;
                
                vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
                gl_Position = projectionMatrix * mvPosition;
                gl_PointSize = max(size * (400.0 / -mvPosition.z) * u_pixelRatio, 50.0);            
            }
        `;

        // 片元着色器
        this.fragmentShader = `
            precision highp float;
            
            uniform float u_opacity;
            varying float vLife;
            varying vec3 vPos;
            
            void main() {
                // 圆形粒子
                vec2 center = gl_PointCoord - vec2(0.5);
                float dist = length(center);
                // 🔧 强制红色，完全不透明
                vec3 color = vec3(1.0, 0.0, 0.0); // 纯红
                float alpha = 1.0; // 不透明
                
                gl_FragColor = vec4(color, alpha);
            }
        `;
    }

    _createParticleSystem() {
        console.log(`🌩️ 创建 ${this.particleCount} 个粒子`);

        const geometry = new THREE.BufferGeometry();
        const positions = new Float32Array(this.particleCount * 3);
        const velocities = new Float32Array(this.particleCount * 3);
        const lifetimes = new Float32Array(this.particleCount);
        const sizes = new Float32Array(this.particleCount);

        // 解析边界
        const [southWest, northEast] = this.bounds;
        const minLng = southWest[0], minLat = southWest[1];
        const maxLng = northEast[0], maxLat = northEast[1];

        for (let i = 0; i < this.particleCount; i++) {
            // 随机地理坐标
            const lng = minLng + Math.random() * (maxLng - minLng);
            const lat = minLat + Math.random() * (maxLat - minLat);
            const height = Math.random() * this.maxHeight;

            // 转换为米（简化版）
            const x = (lng - minLng) * 111320;
            const z = (lat - minLat) * 111320;

            positions[i * 3] = x;
            positions[i * 3 + 1] = height;
            positions[i * 3 + 2] = z;

            // 随机速度
            velocities[i * 3] = (Math.random() - 0.5) * 5;
            velocities[i * 3 + 1] = Math.random() * 2 + 0.5;
            velocities[i * 3 + 2] = (Math.random() - 0.5) * 5;

            lifetimes[i] = Math.random();
            sizes[i] = Math.random() * 40 + 20;
        }

        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geometry.setAttribute('velocity', new THREE.BufferAttribute(velocities, 3));
        geometry.setAttribute('life', new THREE.BufferAttribute(lifetimes, 1));
        geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1));

        // =========== 关键修复：使用 RawShaderMaterial ===========
        const material = new THREE.RawShaderMaterial({
            uniforms: {
                u_time: { value: 0 },
                u_pixelRatio: { value: window.devicePixelRatio || 1 },
                u_opacity: { value: this.opacity }
            },
            vertexShader: this.vertexShader,
            fragmentShader: this.fragmentShader,
            transparent: true,
            depthWrite: false,
            depthTest: true,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide
        });

        this.cloudParticles = new THREE.Points(geometry, material);


        this.scene.add(this.cloudParticles);
        console.log('✅ 粒子系统创建完成');
    }

    _updateParticles(delta) {
        if (!this.cloudParticles?.geometry) return;

        const geometry = this.cloudParticles.geometry;
        const positions = geometry.attributes.position.array;
        const lifetimes = geometry.attributes.life.array;
        const velocities = geometry.attributes.velocity.array;

        for (let i = 0; i < this.particleCount; i++) {
            lifetimes[i] -= delta * 0.1;

            if (lifetimes[i] <= 0) {
                lifetimes[i] = 1.0;
                positions[i * 3 + 1] = 0; // 重置Y
            }

            if (this.animationEnabled) {
                positions[i * 3] += velocities[i * 3] * delta;
                positions[i * 3 + 1] += velocities[i * 3 + 1] * delta * 50;
                positions[i * 3 + 2] += velocities[i * 3 + 2] * delta;
            }
        }

        geometry.attributes.position.needsUpdate = true;
        geometry.attributes.life.needsUpdate = true;
    }


    onAdd(map, gl) {
        console.log('🗺️ CloudLayer 添加到地图');
        this.map = map;

        this.renderer = new THREE.WebGLRenderer({
            canvas: map.getCanvas(),
            context: gl,
            antialias: true,
            alpha: true
        });
        this.renderer.autoClear = false;
        this.renderer.setPixelRatio(window.devicePixelRatio || 1);
        this.renderer.setSize(map.getCanvas().width, map.getCanvas().height, false);

        // 使用 THREE.Camera 并禁用自动更新
        this.scene = new THREE.Scene();
        this.camera = new THREE.Camera();
        this.camera.matrixAutoUpdate = false;
        // 光照（调试时可以省略，因为后面我们用 BasicMaterial）
        const ambient = new THREE.AmbientLight(0xffffff, 0.6);
        this.scene.add(ambient);

        // 参数
        const lng = 121.0, lat = 23.7;
        const altitudeMeters = 200;
        const cubeSideMeters = 200;

        // mercator 转换
        const merc = mapboxgl.MercatorCoordinate.fromLngLat([lng, lat], altitudeMeters);
        console.log('merc', merc);

        const meterInMerc = typeof merc.meterInMercatorCoordinateUnits === 'function'
            ? merc.meterInMercatorCoordinateUnits()
            : (console.warn('no meterInMercatorCoordinateUnits'), 1e-8);
        console.log('meterInMerc', meterInMerc);

        // 用“米”为单位构造几何，并按 meterInMerc 缩放到 merc 单位
        const geoMeters = new THREE.BoxGeometry(cubeSideMeters, cubeSideMeters, cubeSideMeters);
        const mat = new THREE.MeshBasicMaterial({ color: 0x2a69ff }); // debug friendly
        // 可临时关闭深度测试以排查遮挡问题：
        // mat.depthTest = false; mat.depthWrite = false;

        this.cube = new THREE.Mesh(geoMeters, mat);
        // 缩放到 merc 单位
        this.cube.scale.set(meterInMerc, meterInMerc, meterInMerc);

        // 把立方体底面对齐到 altitudeMeters（所以 center 上移半高）
        const halfHeightMerc = (cubeSideMeters * meterInMerc) / 2;
        this.cube.position.set(merc.x, merc.y, merc.z + halfHeightMerc);

        this.scene.add(this.cube);

        // 添加一个小红球标记实际 merc 点，便于定位（不受光照影响）
        const marker = new THREE.Mesh(
            new THREE.SphereGeometry(1, 12, 12),
            new THREE.MeshBasicMaterial({ color: 0xff0000 })
        );
        marker.scale.setScalar(3 * meterInMerc); // 半径 ~3m
        marker.position.set(merc.x, merc.y, merc.z);
        this.scene.add(marker);

        this._createParticleSystem();

        // 时钟与其他初始化
        this.clock = new THREE.Clock();

        this.clock.start();

        // 如果希望在交互后画面立即更新（可选）
        map.on('resize', () => {
            this.renderer.setSize(map.getCanvas().width, map.getCanvas().height, false);
        });
    }

    render(gl, matrix) {
        if (!this.renderer || !this.scene || !this.camera || !this.clock) return;

        const delta = this.clock.getDelta();
        const elapsed = this.clock.getElapsedTime();

        this._updateParticles(delta);

        // 更新 uniform
        if (this.cloudParticles?.material?.uniforms) {
            this.cloudParticles.material.uniforms.u_time.value = elapsed;
        }

        // 把 Mapbox 的投影矩阵赋给 camera，并禁止相机自动更新
        this.camera.projectionMatrix = new THREE.Matrix4().fromArray(matrix);
        this.camera.matrixAutoUpdate = false;
        // optional: ensure world matrices up-to-date
        this.camera.updateMatrixWorld(true);

        this.renderer.state.reset();
        this.renderer.render(this.scene, this.camera);
    }

    onRemove() {
        console.log('🗑️ CloudLayer 移除');

        if (this.scene) {
            this.scene.traverse(obj => {
                if (obj.geometry) obj.geometry.dispose();
                if (obj.material) obj.material.dispose();
            });
            this.scene = null;
        }

        this.renderer?.dispose();
        this.renderer = null;
        this.camera = null;
        this.cloudParticles = null;
    }

    setOpacity(value) {
        this.opacity = Math.max(0, Math.min(1, value));
        if (this.cloudParticles?.material?.uniforms?.u_opacity) {
            this.cloudParticles.material.uniforms.u_opacity.value = this.opacity;
        }
    }

    setAnimationEnabled(enabled) {
        this.animationEnabled = enabled;
    }
}

export default CloudLayer;