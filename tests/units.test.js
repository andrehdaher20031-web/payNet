const test = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {MongoMemoryReplSet} = require('mongodb-memory-server');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/User');
const Payment = require('../models/Payment');
const {unitCost} = require('../services/unitPricing');
const {tick, settle, review} = require('../workers/unitWorker');
const {refundManualPayment} = require('../services/payments.services');
const phone = '0999999999';
test('unit rates and bounds', () => {
  for (const n of [0,5,15,20010,10.5]) assert.equal(unitCost('mtn',n,phone),null);
  assert.equal(unitCost('mtn',1000,phone),1075);
  assert.equal(unitCost('mtn',20000,phone),21500);
  assert.equal(unitCost('syriatel',1.92,phone),2.06);
  assert.equal(unitCost('syriatel',1,phone),null);
  assert.equal(unitCost('syriatel',125,'123'),null);
});
test('atomic wallet, duplicate confirmation, recovery, verified fallback and refund', async t => {
  const db = await MongoMemoryReplSet.create({replSet:{count:1}});
  t.after(async () => {await mongoose.disconnect(); await db.stop();});
  await mongoose.connect(db.getUri());
  await Promise.all([Payment,User,require('../models/DailyStats'),require('../models/WalletAdjustment')].map(m=>m.init()));
  const app = express();
  app.use(express.json());
  app.use('/payment',require('../routes/paymentRoutes'));
  let answer = 'unknown';
  const calls = [];
  const verified = [];
  app.post('/mock',async (req,res) => {
    const wrong = await verify({...req.body,checkOnly:!req.body.checkOnly});
    const valid = await verify(req.body);
    const replay = await verify(req.body);
    verified.push([wrong.status,valid.status,replay.status]);
    calls.push(req.body);
    res.json({id:req.body.id,state:answer});
  });
  const server = app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>server.close());
  const base = 'http://127.0.0.1:'+server.address().port;
  process.env.JWT_SECRET = randomUUID();
  const http = global.fetch;
  const bridge = 'https://daherserver-zgmy.onrender.com/api/paynet-units';
  const verify = body => http(base+'/payment/unit-verify',{method:'POST',
    headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  global.fetch = (url,options) => {
    if (url === bridge) return http(base+'/mock',options);
    if (url.startsWith(base+'/')) return http(url,options);
    throw Error('External requests disabled');
  };
  t.after(()=>{global.fetch=http;});
  const user = await User.create({email:'unit@test.invalid',balance:1500});
  const balance = async () => (await User.findById(user.id)).balance;
  const post = async (extra={}) => {
    const response = await fetch(base+'/payment/internet-full',{method:'POST',
      headers:{'content-type':'application/json',authorization:'Bearer '+jwt.sign({id:user.id},process.env.JWT_SECRET)},
      body:JSON.stringify({company:'تحويل وحدات MTN',landline:phone,speed:'0',amount:1000,
        calculatedAmount:'1075.00',unitRequestId:randomUUID(),...extra})});
    return {status:response.status,...await response.json()};
  };
  assert.equal((await post({calculatedAmount:1})).status,400);
  const two = await Promise.all([post(),post({landline:'0988888888'})]);
  assert.deepEqual(two.map(r=>r.status).sort(),[200,400]);
  const first = two.find(r=>r.status===200).payment;
  const id = first._id;
  const same = {landline:first.landline};
  assert.equal((await post({...same,unitRequestId:first.unitKey.split(':')[1]})).payment._id,id);
  assert.equal(await balance(),425);
  await Promise.all([tick(),tick()]);
  assert.equal(calls.length,1);
  assert.deepEqual(verified,[[403,200,403]]);
  assert.equal((await Payment.findById(id)).unitReviewReady,true);
  await assert.rejects(refundManualPayment({id,reason:'checked'}));
  await settle({...review,_id:id},{state:'manual'});
  const refund = () => refundManualPayment({id,reason:'confirmed no recharge'});
  await Promise.all([refund(),refund()]);
  assert.equal(await balance(),1500);
  assert.equal((await post(same)).repeatId,id);
  const second = await post({...same,confirmRepeat:id});
  assert.equal(second.status,200);
  answer = 'waiting';
  await tick();
  await Payment.updateOne({_id:second.payment._id},{$set:{unitCheckAfter:new Date(0)}});
  answer = 'completed';
  await tick();
  assert.equal(calls.at(-1).checkOnly,true);
  assert.deepEqual(verified.at(-1),[403,200,403]);
  assert.equal((await Payment.findById(second.payment._id)).status,'تم التسديد');
  assert.equal(await balance(),425);
  const syr = await post({company:'تحويل وحدات سريتل',amount:1.92,calculatedAmount:2.06});
  assert.equal(syr.status,200);
  answer = 'manual';
  await tick();
  assert.equal((await Payment.findById(syr.payment._id)).status,'جاري التسديد');
  assert.equal(await balance(),422.94);
  const old = await Payment.create({user:user.id,company:'تحويل وحدات MTN',amount:100,status:'جاري التسديد'});
  await tick();
  assert.equal((await Payment.findById(old.id)).status,'جاري التسديد');
  assert.equal((await verify({...calls[0],id:old.id})).status,403);
  assert.equal((await post({company:'تحويل فاتورة MTN',amount:20,calculatedAmount:21.5})).payment.paymentMode,'manual');
  assert.equal((await post({company:'تحويل كاش سريتل',amount:30,calculatedAmount:32.25})).payment.paymentMode,'manual');

  const {active,permitHash} = require('../workers/unitWorker');
  const expired = 'f'.repeat(64);
  const stale = await Payment.create({...active,user:user.id,unitKey:randomUUID(),unitCarrier:'mtn',
    automationStatus:'processing',automationStartedAt:new Date(Date.now()-61000),
    amount:100,calculatedAmount:107.5,landline:phone,unitPermitHash:permitHash(expired,false)});
  assert.equal((await verify({id:stale.id,permit:expired,checkOnly:false})).status,403);
  assert.equal((await verify({id:stale.id,checkOnly:false})).status,403);

  // Optional cross-repository test. Replace Firebase and APISyria before loading the built bridge.
  if (process.env.TEST_DAHER_ROOT) {
    const {createRequire} = require('node:module');
    const remote = createRequire(require('node:path').join(process.env.TEST_DAHER_ROOT,'package.json'));
    const records = new Map();
    function stub(name,exports) {
      const filename = remote.resolve(name);
      require.cache[filename] = {filename,loaded:true,exports};
    }
    stub('./firebaseConfig.js',{database:{}});
    stub('firebase/database',{
      ref:(_,path)=>path,
      get:async path=>({val:()=>records.get(path)}),
      runTransaction:async(path,fn)=>{
        const value = fn(records.get(path) ?? null);
        if (value !== undefined) records.set(path,value);
        return {committed:value!==undefined,snapshot:{val:()=>value}};
      },
    });
    const sent = [];
    global.fetch = async (url,options)=>{
      if (url === bridge) return http(base+'/api/paynet-units',options);
      if (url === 'https://paynet-1.onrender.com/api/payment/unit-verify')
        return http(base+'/payment/unit-verify',options);
      if (url.startsWith(base+'/')) return http(url,options);
      assert.match(url,/^https:\/\/apisyria\.com\//);
      sent.push(JSON.parse(options.body));
      return sent.length === 1 ?
        {status:422,json:async()=>({success:false,data:{stage:'rejected',code:'INSUFFICIENT_BALANCE'}})} :
        {status:200,json:async()=>({success:true,data:{stage:'done',transaction_id:'bridge-sale'}})};
    };

    process.env.APISYRIA_API_KEY = 'mock';
    process.env.MTN_CASH_ACCOUNTS = JSON.stringify(['1','2'].map(id=>({id,name:'mock',phone:'090000000'+id,pin:'0000'})));
    app.use('/api/paynet-units',remote('./dist/services/unitBridge').unitBridge);
    const before = await balance();
    const order = await post({amount:50,calculatedAmount:53.75});
    await tick();
    const saved = await Payment.findById(order.payment._id);
    assert.deepEqual(sent.map(s=>s.phone),['0900000001','0900000002']);
    assert.equal(saved.receiptNumber,'bridge-sale');
    assert.equal(saved.status,'تم التسديد');
    assert.equal(await balance(),Number((before-53.75).toFixed(2)));
  }
});
