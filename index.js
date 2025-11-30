import '../mapbox-gl-js/dist/mapbox-gl-dev';
import '../mapbox-gl-js/dist/mapbox-gl.css';
import './access_token_generated';
import CloudLayer from './CloudLayer';

// Ensure the mapboxgl object is available
let map = new mapboxgl.Map({
    container: 'map',
    //style: {"version": 8, layers: [],},
    //style: 'mapbox://styles/mapbox/streets-v12',
    style: 'mapbox://styles/mapbox/satellite-v9',
    //style: 'satellite.json',
    //style: 'streets.json',
    //style: 'mapbox://styles/mapbox/satellite-v9',
    //style: './streets-v12.json',
    //style:'./styles/satellite-v9/satellite.json',
    center: [121.0, 23.7],//proj4('EPSG:4529', 'EPSG:4490', [41482593.507301, 4957633.760246238]),
    //center:[116.3, 39.8],
    maxBounds: [112, 20, 125, 30],
    zoom: 7,
    maxZoom: 20,
    projection: { name: 'globe' },
    minZoom: 7,
    antialias: true
});

// 全局变量
let cloudLayer = null;

map.on('load', () => {
    map.addSource('mapbox-dem1', {
        type: 'raster-dem',
        tiles: ['http://localhost:8080/tiles/terrain/{z}/{x}/{y}.webp'],
        tileSize: 512
    });

    //map.setTerrain({ source: 'mapbox-dem1', exaggeration: 1.5 });
    map.setFog({ color: '#def', range: [0.8, 8] });

    console.log('地图加载完成，添加云雾效果...');

    // 创建云雾图层实例
    cloudLayer = new CloudLayer({
        id:'clouds',
        particleCount: 5000,
        bounds: [
            [121.2, 23.7], // 西南角
            [122.6, 24.7]  // 东北角
        ],
        maxHeight: 3000, // 最大高度（米）
        opacity: 0.6
    });

    // 添加图层
    map.addLayer(cloudLayer);

    // 绑定控制面板
    bindControls();
});

// 绑定控制面板事件
function bindControls() {
    // 透明度控制
    const opacitySlider = document.getElementById('opacity');
    const opacityValue = document.getElementById('opacity-value');

    opacitySlider.addEventListener('input', (e) => {
        const value = parseFloat(e.target.value);
        opacityValue.textContent = value.toFixed(1);
        if (cloudLayer) {
            cloudLayer.setOpacity(value);
        }
    });

    // 粒子数量控制（需要重新创建图层）
    const countSlider = document.getElementById('count');
    const countValue = document.getElementById('count-value');

    countSlider.addEventListener('change', (e) => {
        const value = parseInt(e.target.value);
        countValue.textContent = value;

        if (cloudLayer && map) {
            // 移除旧图层
            map.removeLayer('clouds');

            // 创建新图层
            cloudLayer = new CloudLayer({
                particleCount: value,
                bounds: [
                    [121.2, 23.7], // 西南角
                    [122.6, 24.7]  // 东北角
                ],
                maxHeight: 3000,
                opacity: parseFloat(opacitySlider.value)
            });

            map.addLayer(cloudLayer);
        }
    });

    // 动画开关
    const animateCheckbox = document.getElementById('animate');
    animateCheckbox.addEventListener('change', (e) => {
        if (cloudLayer) {
            cloudLayer.setAnimationEnabled(e.target.checked);
        }
    });
}

// 窗口大小调整
window.addEventListener('resize', () => {
    map.resize();
});

document.addEventListener('keydown', (e) => {
    if (e.key === 'd') {
        console.log('=== 云雾图层调试信息 ===');
        console.log('场景:', cloudLayer.scene);
        console.log('粒子:', cloudLayer.cloudParticles);
        console.log('相机:', cloudLayer.camera);
        console.log('渲染器:', cloudLayer.renderer);
        
        // 强制高亮显示所有粒子
        if (cloudLayer.cloudParticles) {
            cloudLayer.cloudParticles.material.uniforms.u_opacity.value = 1.0;
            cloudLayer.cloudParticles.material.uniforms.u_pixelRatio.value = 10;
        }
    }
});
