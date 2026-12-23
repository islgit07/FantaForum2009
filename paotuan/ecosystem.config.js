module.exports = {
  apps: [{
    name: 'paotuan',
    script: 'server.js',
    cwd: '/opt/qq-paotuan',
    env: {
      PORT: 8081,
      HOST: '127.0.0.1',
      GUAI_DAN_DB: '/opt/fanta-data/db.json'
    },
    max_memory_restart: '300M',
    autorestart: true,
    out_file: '/root/.pm2/logs/paotuan-out.log',
    error_file: '/root/.pm2/logs/paotuan-error.log',
    merge_logs: true
  }]
};
