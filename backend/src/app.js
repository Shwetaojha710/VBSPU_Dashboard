const express = require('express');
const cors = require('cors');
const config = require('./config');
const routes = require('./routes');
const notFound = require('./middleware/notFound');
const errorHandler = require('./middleware/errorHandler');

const app = express();

/** Allow localhost + LAN dashboard origins (dev machines often open via 192.168.x.x:4200). */
const allowedOrigins = new Set(
  String(config.corsOrigin || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
);
allowedOrigins.add('http://localhost:4200');
allowedOrigins.add('http://127.0.0.1:4200');

app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin || allowedOrigins.has(origin) || /^http:\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.)[\d.]+:4200$/.test(origin)) {
        return cb(null, true);
      }
      return cb(null, false);
    },
    credentials: true,
  })
);
app.use(express.json());

app.use('/api', routes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
