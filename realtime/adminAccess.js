function isLiveAdmin(request) {
  return Boolean(request.session?.userId && request.session.userType === 'admin');
}

function refreshAdmin(socket) {
  if (!isLiveAdmin(socket.request)) return Promise.resolve(false);
  return new Promise(resolve => {
    socket.request.session.reload(error => resolve(!error && isLiveAdmin(socket.request)));
  });
}

function installLiveAccess(io, sessions) {
  io.engine.use((req, res, next) => {
    if (req._query.sid || req._query.live !== 'admin') return next();
    const origin = req.headers.origin;
    if (origin) {
      try {
        if (new URL(origin).host !== req.headers.host) return next(new Error('Forbidden'));
      } catch { return next(new Error('Forbidden')); }
    }
    sessions(req, res, next);
  });
}

module.exports = { installLiveAccess, refreshAdmin };
