const names = ['CityGenerator', 'RoadSystem', 'ForestManager', 'WaterSystem', 'InstanceEditor'];
for (const n of names) {
  try {
    const m = await import(`../src/world/${n}.js`);
    console.log('IMPORT OK ', n, Object.keys(m).join(','));
  } catch (e) {
    console.log('IMPORT ERRO', n, e.message.split('\n')[0]);
  }
}
