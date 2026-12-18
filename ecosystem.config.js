module.exports = {
  apps: [{
    name: 'fanta-forum',
    script: '/opt/fanta-forum/server.js',
    cwd: '/opt/fanta-forum',
    node_args: '--max-old-space-size=1536',
    max_memory_restart: '1800M',
    env: {
      FANTA_DATA: '/opt/fanta-data',
      NODE_OPTIONS: '--max-old-space-size=1536'
    }
  }]
};
