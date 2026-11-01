// routes/balanceRoutes.js
const express = require('express');
const router = express.Router();

const Balance = require('../models/Balance');
const User = require('../models/User');
const authMiddleware = require('../middleware/auth');
const requireAdmin = require('../middleware/requireAdmin');
const { sypAmount } = require('../utils/money');
const { confirmPaymentService } = require('../services/payments.services');
const { cache } = require('../services/cache.service');
const {
  buildDateRange,
  escapeRegex,
  getPagination,
  paginatedResponse,
} = require('../utils/pagination');
// const { confirmPaymentService } = require('../services/confirmPaymentService'); // تأكد من المسار

const BALANCE_FIELDS =
  'destination name number operator amount noticeNumber amountDaen date isConfirmed status createdAt user';
const MANUAL_PAYMENT_REVIEW_MESSAGE = 'جار التاكد من الدفعة بشكل يدوي الرجاء الانتظار';

const invalidateBalanceCache = async () => {
  await cache.delByPrefix('balance:');
  await cache.delByPrefix('report:');
  await cache.delByPrefix('users:');
};

const buildBalanceFilters = (query = {}, baseFilter = {}) => {
  const filter = { ...baseFilter };
  const dateRange = buildDateRange(query);
  if (dateRange) filter.date = dateRange;
  if (query.search) {
    const search = new RegExp(escapeRegex(query.search), 'i');
    filter.$or = [{ name: search }, { destination: search }, { operator: search }];
  }
  return filter;
};
router.post('/haram', authMiddleware, async (req, res) => {
  try {
    const { destination, name, number, operator, noticeNumber, amount, date } =
      req.body;

    const userId = req.user.id;
    const cleanNoticeNumber = String(noticeNumber || '').trim();

    if (!/^\d{1,30}$/.test(cleanNoticeNumber)) {
      return res.status(400).json({
        message: MANUAL_PAYMENT_REVIEW_MESSAGE,
      });
    }

    const existingNotice = await Balance.collection.findOne({ noticeNumber: { $in: [cleanNoticeNumber, Number(cleanNoticeNumber)] } });

    if (existingNotice) {
      return res.status(409).json({
        message: MANUAL_PAYMENT_REVIEW_MESSAGE,
      });
    }

    const balanceDaen = await Balance.findOne({}).sort({ _id: -1 });
    const amountDaen = balanceDaen?.amountDaen || 0;

    const user = await User.findById(userId);

    if (!user) {
      return res.status(404).json({
        message: MANUAL_PAYMENT_REVIEW_MESSAGE,
      });
    }

    const balanceDoc = new Balance({
      user: userId,
      destination,
      name: user.email,
      number,
      operator,
      noticeNumber: cleanNoticeNumber,
      amount: Number(sypAmount(amount)),
      date,
      amountDaen,
    });

    await balanceDoc.save();
    await invalidateBalanceCache();

    if (!process.env.SHAMCASH_ACCOUNT_ADDRESS || !process.env.SHAMCASH_API_KEY) return res.status(202).json({ message: MANUAL_PAYMENT_REVIEW_MESSAGE });
    const params = new URLSearchParams({ resource: 'shamcash', action: 'find_tx', tx: cleanNoticeNumber, account_address: process.env.SHAMCASH_ACCOUNT_ADDRESS, api_key: process.env.SHAMCASH_API_KEY });
    const response = await fetch('https://apisyria.com/api/v1?' + params, { signal: AbortSignal.timeout(20000) });

    if (!response.ok) {
      console.log('API Error:', response.status);

      return res.status(500).json({
        message: MANUAL_PAYMENT_REVIEW_MESSAGE,
      });
    }

    const autoConfirm = await response.json();

    if (!autoConfirm?.data?.found) {
      return res.status(404).json({
        message: MANUAL_PAYMENT_REVIEW_MESSAGE,
      });
    }

    const apiDate = new Date(
      autoConfirm.data.transaction.datetime.replace(' ', 'T')
    );

    const requestDate = new Date(date);

    const diffMs = Math.abs(apiDate.getTime() - requestDate.getTime());
    const diffHours = diffMs / (1000 * 60 * 60);


    if (
      Number(autoConfirm?.data?.transaction?.amount) === Number(amount) &&
      autoConfirm?.data?.transaction?.currency === 'SYP' &&
      diffHours <= 48
    ) {
      await confirmPaymentService({
        id: balanceDoc.id,
        amount: Number(amount),
      });

      return res.status(200).json({
        message: 'تم اضافة الرصيد تلقائيا بنجاح',
      });
    }

    return res.status(200).json({
      message: MANUAL_PAYMENT_REVIEW_MESSAGE,
    });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: MANUAL_PAYMENT_REVIEW_MESSAGE });
    console.error('Deposit verification failed:', error.code || error.name);

    return res.status(error.status || 500).json({
      message: MANUAL_PAYMENT_REVIEW_MESSAGE,
    });
  }
});

router.get('/all', authMiddleware, async (req, res) => {
  try {
    const userId = req.user.id;
    const { page, limit, skip } = getPagination(req.query);
    const filter = buildBalanceFilters(req.query, { user: userId });
    const [payments, total] = await Promise.all([
      Balance.find(filter)
        .select(BALANCE_FIELDS)
        .sort({ date: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Balance.countDocuments(filter),
    ]);
    res.json(paginatedResponse({ data: payments, page, limit, total }));
  } catch (error) {
    console.error('خطأ في جلب الدفعات:', error);
    res.status(500).json({ message: 'حدث خطأ في الخادم' });
  }
});

router.get('/all-admin', authMiddleware, requireAdmin, async (req, res) => {
  try {
    const { page, limit, skip } = getPagination(req.query);
    const filter = buildBalanceFilters(req.query);
    const [payments, total] = await Promise.all([
      Balance.find(filter)
        .select(BALANCE_FIELDS)
        .sort({ date: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Balance.countDocuments(filter),
    ]);
    res.json(paginatedResponse({ data: payments, page, limit, total }));
  } catch (error) {
    console.error('خطأ في جلب الدفعات:', error);
    res.status(500).json({ message: 'حدث خطأ في الخادم' });
  }
});

module.exports = router;
