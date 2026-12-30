const fs = require('node:fs/promises');
const path = require('node:path');
const { withDangerousMod } = require('expo/config-plugins');

module.exports = config => withDangerousMod(config, ['android', async result => {
  // React Native 0.85's Gradle plugin uses a toolchain resolver that requires Gradle 8.
  const file = path.join(result.modRequest.platformProjectRoot, 'gradle', 'wrapper', 'gradle-wrapper.properties');
  const properties = await fs.readFile(file, 'utf8');
  const updated = properties.replace(/^(distributionUrl=.*\/gradle-)[\d.]+(-bin\.zip)$/m,
    (_line, prefix, suffix) => `${prefix}8.14.4${suffix}`);
  if (updated !== properties) await fs.writeFile(file, updated);
  return result;
}]);
