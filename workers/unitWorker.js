const Payment = require('../models/Payment');
const { randomUUID, randomBytes, createHash } = require('node:crypto');
const bridge = 'https://daherserver-zgmy.onrender.com/api/paynet-units';
const permitHash = (permit,checkOnly) => createHash('sha256')
  .update((checkOnly ? 'status:' : 'transfer:') + permit).digest('hex');
const { atomic } = require('../services/payments.services');
const { recordPaymentStats } = require('../services/dailyStats.service');
const { cache } = require('../services/cache.service');
const { publishPendingPayments } = require('../services/pendingPaymentsEvents.service');

const active = { automationProvider:'daher-units', status:'قيد التنفيذ', paymentMode:'automatic' };
const review = { ...active, automationStatus:'verification_required', unitReviewReady:true };

async function notify(io) {
  await Promise.allSettled(['payments:', 'report:', 'balance:'].map(key => cache.delByPrefix(key)));
  if (!io) return;
  const rows = await Payment.find({status:{$in:['جاري التسديد','بدء التسديد']},
    'extra.provider':{$nin:['aleso','prowave','alragheb']}})
    .select('landline company speed email amount calculatedAmount paymentType status note createdAt user')
    .sort({createdAt:-1}).limit(500).lean();
  publishPendingPayments(io, rows);
}

async function settle(filter, outcome, io, evidence) {
  const result = await atomic(async session => {
    const row = await Payment.findOne(filter).session(session);
    if (!row) return null;
    const before = row.toObject();
    row.unitPermitHash = undefined;
    row.unitReviewReady = false;
    row.unitCheckAfter = undefined;
    row.automationReason = null;
    if (evidence) row.extra = {...row.extra, unitReview:evidence};
    if (outcome.state === 'completed') {
      row.status = 'تم التسديد';
      row.automationStatus = 'completed';
      row.automationCompletedAt = new Date();
      row.receiptNumber = outcome.receipt || String(row._id);
    } else if (outcome.state === 'manual') {
      row.status = 'جاري التسديد';
      row.paymentMode = 'manual';
      row.automationStatus = 'manual_required';
      row.automationReason = 'تأكد عدم الشحن الآلي';
    } else {
      row.automationStatus = 'verification_required';
      row.automationReason = 'بانتظار التحقق من الشحن';
      row.unitReviewReady = outcome.state === 'unknown';
      if (!row.unitReviewReady) row.unitCheckAfter = new Date(Date.now()+15000);
    }
    await row.save({session});
    if (row.status !== before.status) {
      await recordPaymentStats(before,-1,session);
      await recordPaymentStats(row,1,session);
    }
    return row;
  });
  if (result) await notify(io);
  return result;
}

async function dispatch(row, checkOnly, permit) {
  const id = String(row._id);
  const response = await fetch(bridge,{
    method:'POST', redirect:'error', signal:AbortSignal.timeout(120000),
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({id,permit,checkOnly})
  });
  if (!response.ok) return {state:'waiting'};
  const data = await response.json();
  if (data.id !== id || !['completed','manual','unknown'].includes(data.state)) return {state:'waiting'};
  return data;
}

async function tick(io) {
  const permit = randomBytes(32).toString('hex');
  const claim = randomUUID();
  const previous = await Payment.findOneAndUpdate({...active,$or:[
    {automationStatus:'pending'},
    {automationStatus:{$in:['processing','verification_required']},unitCheckAfter:{$lte:new Date()}}
  ]},[{$set:{
    unitPermitHash:{$cond:[{$eq:['$automationStatus','pending']},permitHash(permit,false),permitHash(permit,true)]},
    automationStatus:'processing',automationStartedAt:new Date(),automationClaimId:claim,
    unitCheckAfter:new Date(Date.now()+135000)
  }}],{sort:{createdAt:1},new:false}).lean();
  if (!previous) return;
  // Recovery only checks the durable bridge record. Never repeat a provider call.
  const checkOnly = previous.automationStatus !== 'pending';
  const result = await dispatch(previous,checkOnly,permit).catch(error => {
    // A failed status lookup says nothing about the original transfer.
    const notSent = ['ECONNREFUSED','ENOTFOUND','EAI_AGAIN'].includes(error.cause?.code);
    return {state:!checkOnly && notSent ? 'manual' : 'waiting'};
  });
  await settle({...active,_id:previous._id,automationClaimId:claim}, result, io);
}

function start(io) {
  async function run() {
    try { await tick(io); }
    catch (error) { console.error('Unit payment worker:', error.name); }
    finally { setTimeout(run,1500).unref(); }
  }
  run();
}

module.exports = {start, tick, settle, review, active, permitHash};
