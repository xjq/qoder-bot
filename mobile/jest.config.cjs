const preset = require('jest-expo/jest-preset');

module.exports = {
  preset: 'jest-expo',
  transform: {
    ...preset.transform,
    '^.+\\.mjs$': preset.transform['\\.[jt]sx?$'],
  },
  moduleFileExtensions: ['js', 'jsx', 'ts', 'tsx', 'mjs', 'json', 'node'],
  moduleNameMapper: {
    '^@babel/runtime/(.*)$': '<rootDir>/node_modules/@babel/runtime/$1',
  },
  testMatch: ['<rootDir>/src/test/**/*.test.ts', '<rootDir>/src/test/**/*.test.tsx'],
  transformIgnorePatterns: [
    'node_modules/(?!(?:\\.pnpm/)?((jest-)?react-native|@react-native(-community)?|expo(nent)?|@expo(nent)?/.*|react-native-svg|react-native-safe-area-context))',
  ],
  clearMocks: true,
};