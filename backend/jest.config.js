module.exports = {
  testEnvironment: 'node',
  // Sans collectCoverage, « npm test » ne vérifie pas les seuils ci-dessous.
  collectCoverage: true,
  collectCoverageFrom: ['src/**/*.js', '!src/index.js'],
  coverageThreshold: {
    // Valeurs mesurées le 07/12/2026 : 53,3 / 37,1 / 44,2 / 54,4
    // Seuils un peu en dessous : la CI échoue si la couverture baisse.
    global: {
      statements: 50,
      branches: 34,
      functions: 41,
      lines: 50,
    },
  },
};