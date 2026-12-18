const path = require('path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

const sdkRoot = path.resolve(__dirname, '../..');
const sdkNodeModules = path.join(sdkRoot, 'node_modules') + path.sep;
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const defaultConfig = getDefaultConfig(__dirname);

const config = {
  watchFolders: [sdkRoot],
  resolver: {
    nodeModulesPaths: [path.resolve(__dirname, 'node_modules')],
    blockList: [defaultConfig.resolver.blockList, new RegExp(`^${escapeRegExp(sdkNodeModules)}`)],
  },
};

module.exports = mergeConfig(defaultConfig, config);
