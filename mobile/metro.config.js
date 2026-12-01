const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const serverRoot = path.resolve(__dirname, '../server');
const webSource = path.resolve(__dirname, '../web/src');
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const blocked = [
  new RegExp(`^${escape(serverRoot)}[/\\\\](?:node_modules|test|routes)[/\\\\].*$`),
  new RegExp(`^${escape(webSource)}[/\\\\](?:mocks|test)[/\\\\].*$`),
];

config.watchFolders = [...(config.watchFolders ?? []), serverRoot, webSource];
config.resolver.sourceExts = Array.from(new Set([...config.resolver.sourceExts, 'mjs']));
config.resolver.blockList = [
  ...(Array.isArray(config.resolver.blockList) ? config.resolver.blockList : []),
  ...blocked,
];

module.exports = config;