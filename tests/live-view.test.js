const test = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const express = require('express');
const session = require('express-session');
const {io:connect} = require('socket.io-client');
const {PGlite} = require('@electric-sql/pglite');
const {initRealtime} = require('../realtime/manager');

test('Live View requires a stored admin session and aggregates only for a viewer', {timeout:30000}, async t => {
  const db = new PGlite();
  t.after(()=>db.close());
  await db.exec("CREATE TABLE visitor_logs(visitor_id text, created_at timestamptz, device_type text, referrer text); CREATE TABLE users(created_at timestamptz); INSERT INTO visitor_logs VALUES ('x',now()-interval '2 days','Desktop','Direct'),('x',now(),'Desktop','Direct'),('y',now(),'Mobile','Direct'); INSERT INTO users VALUES (now())");
  const app = express();
  const sessions = session({secret:'fixture', resave:false, saveUninitialized:false});
  app.use(sessions);
  app.get('/fixture/:role',(req,res)=>{req.session.userId=1;req.session.userType=req.params.role;res.end();});
  const server = app.listen(0,'127.0.0.1');
  let queries = 0;
  const io = initRealtime(server,{connect:async()=>({release(){},query:sql=>{queries++;return db.query(sql);}})},sessions);
  t.after(()=>io.close());
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  for(const role of ['employer','admin']){
    const cookie=(await fetch(origin+'/fixture/'+role)).headers.get('set-cookie').split(';')[0];
    const socket=connect(origin,{forceNew:true,transports:['websocket'],query:{live:'admin'},extraHeaders:{cookie,origin},reconnection:false});
    t.after(()=>socket.close());
    await once(socket,'connect');
    const serverSocket=io.sockets.sockets.get(socket.id);
    const state=once(socket,'initial-state');
    await serverSocket.listeners('join-admin-live-view')[0]();
    if(role==='employer'){
      assert.equal(serverSocket.rooms.has('admin-live-view'),false);
      assert.equal(queries,0);
    } else {
      const [{stats}]=await state;
      assert.equal(stats.total,2);
      assert.equal(stats.daily,2);
      assert.equal(stats.rates.total,'50.0');
      assert.equal(stats.history.length,24);
      assert.equal(queries,4);
    }
    socket.close();
  }
});
