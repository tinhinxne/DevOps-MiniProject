module.exports = {
  testEnvironment: 'node',
  // Sans collectCoverage, « npm test » ne vérifie pas les seuils ci-dessous.
  collectCoverage: true,
  collectCoverageFrom: ['src/**/*.js', '!src/index.js'],
  coverageThreshold: {
    // Valeurs mesurées le 20/12/2026 : 95,3 / 89,3 / 87,2 / 95,7
    // Seuils un peu en dessous : la CI échoue si la couverture baisse.
    global: {
      statements: 92,
      branches: 86,
      functions: 83,
      lines: 92,
    },
  },
};