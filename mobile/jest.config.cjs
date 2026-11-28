module.exports = {
  preset: 'jest-expo',
  testMatch: ['<rootDir>/src/test/**/*.test.tsx'],
  transformIgnorePatterns: [
    'node_modules/(?!(?:\\.pnpm/)?((jest-)?react-native|@react-native(-community)?|expo(nent)?|@expo(nent)?/.*|react-native-svg|react-native-safe-area-context))',
  ],
  clearMocks: true,
};
