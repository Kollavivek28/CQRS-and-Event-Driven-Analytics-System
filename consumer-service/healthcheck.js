// healthcheck.js – used by Docker HEALTHCHECK CMD
// Writes a sentinel file when the service is healthy

const fs = require('fs');
const path = require('path');

const healthFile = path.join('/tmp', 'consumer-healthy');

if (fs.existsSync(healthFile)) {
  process.exit(0);
} else {
  process.exit(1);
}
