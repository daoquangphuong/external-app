const express = require('express');
const path = require('path');

const app = express();
const PORT = 3456;

app.use('/apps', express.static(path.join(__dirname, 'apps')));

app.listen(PORT, () => {
  console.info(`Server is running at: http://localhost:${PORT}/apps`);
});
