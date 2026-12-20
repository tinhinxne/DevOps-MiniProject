module.exports = {
  testEnvironment: 'node',
  // Sans collectCoverage, « npm test » ne vérifie pas les seuils ci-dessous.
  collectCoverage: true,
  collectCoverageFrom: ['src/**/*.js', '!src/index.js'],
  coverageThreshold: {
    // Valeurs mesurées le 19/12/2026 : 95,7 / 89,6 / 86,2 / 95,8
    // Seuils un peu en dessous : la CI échoue si la couverture baisse.
    global: {
      statements: 92,
      branches: 86,
      functions: 83,
      lines: 92,
    },
  },
};