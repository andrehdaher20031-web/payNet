// routes/paymentRoutes.js
const express = require('express');
const router = express.Router();
const User = require('../models/User');
const Payment = require('../models/Payment'); // تأكد أنك استوردت Payment
const saveNumber = require('../models/saveNumber'); // تأكد أنك استوردت Payment
const authMiddleware = require('../middleware/authMiddleware');
const { cache } = require('../services/cache.service');
const { recordPaymentStats } = require('../services/dailyStats.service');
const { publishPendingPayments } = require('../services/pendingPaymentsEvents.service');
const mongoose = require("mongoose");
const {
  getAutomationProvider,
} = require("../config/automationProviders");
const PAYMENT_FIELDS =
  'landline company speed email amount calculatedAmount paymentType status note extra createdAt updatedAt user';
const PENDING_STATUSES = ['جاري التسديد', 'بدء التسديد'];
const ADMIN_PENDING_PAYMENT_FILTER = {
  status: { $in: PENDING_STATUSES },
  $nor: [
    { 'extra.provider': 'prowave', 'extra.operation_type': 'direct_topup' },
    { 'extra.provider': 'prowave', 'extra.prowave_operation_type': 'direct_topup' },
  ],
};
const PROWAVE_DIRECT_TOPUP_ONLY_MESSAGE =
  'طلبات PUBG و Free Fire يجب أن ترسل عبر مسار الشحن المباشر فقط';

const normalizeExtra = (bodyExtra, extraFields = {}) => {
  if (bodyExtra && typeof bodyExtra === 'object' && !Array.isArray(bodyExtra)) {
    return { ...extraFields, ...bodyExtra };
  }

  return bodyExtra !== undefined ? bodyExtra : extraFields;
};

const normalizeServiceText = (value) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');

const getExtraSearchText = (extra) => {
  if (!extra || typeof extra !== 'object' || Array.isArray(extra)) return '';

  return [
    extra.provider,
    extra.formType,
    extra.game,
    extra.service,
    extra.item_group,
    extra.itemGroup,
    extra.product,
    extra.productName,
  ].filter(Boolean).join(' ');
};

const isLegacyProWaveDirectTopUpPayment = ({ landline, company, speed, extra }) => {
  const normalizedText = normalizeServiceText(
    [landline, company, speed, getExtraSearchText(extra)].filter(Boolean).join(' ')
  );

  if (!normalizedText) return false;

  const isFreeFire =
    /\bfree\s*fire\b/.test(normalizedText) || /\bfreefire\b/.test(normalizedText);
  const isPubg =
    /\bpubg\b/.test(normalizedText) &&
    !/\bpubg\s*(mobile\s*)?tr\b/.test(normalizedText) &&
    !/\bpubgtr\b/.test(normalizedText);

  return isPubg || isFreeFire;
};

const invalidatePaymentCache = async () => {
  await cache.delByPrefix('payments:');
  await cache.delByPrefix('report:');
  await cache.delByPrefix('balance:');
};

const emitPendingPayments = async (req) => {
  const io = req.app.get('io');
  if (!io) return;

  const pendingPayments = await Payment.find(ADMIN_PENDING_PAYMENT_FILTER)
    .select(PAYMENT_FIELDS)
    .sort({ createdAt: -1 })
    .limit(500)
    .lean();
  publishPendingPayments(io, pendingPayments);
};

router.post("/internet-full", authMiddleware, async (req, res) => {
  let session;

  const paymentId = new mongoose.Types.ObjectId();

  try {
    const {
      landline,
      company,
      speed,
      amount,
      email,
      paymentType = "cash",
      calculatedAmount,
      extra: bodyExtra,
      ...extraFields
    } = req.body;

    const extra = normalizeExtra(bodyExtra, extraFields);

    const userId = req.user.id;

    // ==========================================
    // 1. Validate payment data
    // ==========================================

    const paymentAmount = Number(amount);
    const amountToDeduct = Number(calculatedAmount);

    if (
      !landline ||
      !company ||
      !speed ||
      !["string", "number"].includes(typeof amount) ||
      !["string", "number"].includes(typeof calculatedAmount) ||
      !Number.isFinite(paymentAmount) ||
      paymentAmount <= 0 ||
      !Number.isFinite(amountToDeduct) ||
      amountToDeduct <= 0 ||
      !["cash", "credit"].includes(paymentType)
    ) {
      return res.status(400).json({
        message: "البيانات غير مكتملة أو غير صحيحة",
      });
    }

    // ==========================================
    // 2. Protect ProWave direct top-up
    // ==========================================

    if (
      isLegacyProWaveDirectTopUpPayment({
        landline,
        company,
        speed,
        extra,
      })
    ) {
      return res.status(400).json({
        message: PROWAVE_DIRECT_TOPUP_ONLY_MESSAGE,
      });
    }

    // ==========================================
    // 3. Check automation availability
    // ==========================================
    const isPackage = String(speed || "").includes("GB");
    const automation = isPackage
      ? null
      : getAutomationProvider(company);

    const isAutomatic = Boolean(automation);

    // Validate automatic payment amount

    if (
      isAutomatic &&
      !Number.isSafeInteger(paymentAmount)
    ) {
      return res.status(400).json({
        message: "مبلغ التسديد الآلي غير صحيح",
      });
    }

    const createError = (statusCode, message) =>
      Object.assign(new Error(message), {
        statusCode,
      });

    let payment;
    let debited;

    // ==========================================
    // 4. Start MongoDB transaction
    // ==========================================

    session = await mongoose.startSession();

    await session.withTransaction(async () => {
      // Get user

      const user = await User.findById(userId)
        .session(session);

      if (!user) {
        throw createError(
          404,
          "المستخدم غير موجود"
        );
      }

      // Check admin role

      const isAdmin = user.role === "admin";

      // ==========================================
      // 5. Check user balance
      // ==========================================

      if (!isAdmin && user.balance < amountToDeduct) {
        throw createError(
          400,
          "الرصيد غير كافٍ"
        );
      }

      // ==========================================
      // 6. Check duplicate payment
      // ==========================================

      const recentDuplicate = await Payment.findOne({
        user: userId,
        landline,
        company,
        speed,
        amount: paymentAmount,
        email,

        createdAt: {
          $gt: new Date(Date.now() - 60 * 1000),
        },

      }).session(session);

      if (recentDuplicate) {
        throw createError(
          409,
          "تم إرسال طلب مماثل خلال الدقيقة الماضية"
        );
      }

      // ==========================================
      // 7. Deduct balance
      // ==========================================

      debited = await User.findOneAndUpdate(
        {
          _id: userId,

          ...(isAdmin
            ? {}
            : {
              balance: {
                $gte: amountToDeduct,
              },
            }),
        },

        {
          $inc: {
            balance: -amountToDeduct,
          },
        },

        {
          new: true,
          session,
        }
      );

      if (!debited) {
        throw createError(
          400,
          "الرصيد غير كافٍ"
        );
      }

      // ==========================================
      // 8. Save payment
      // ==========================================

      payment = new Payment({
        _id: paymentId,

        user: userId,

        landline,
        company,
        speed,
        email,

        amount: paymentAmount,

        calculatedAmount: amountToDeduct,

        paymentType,
        extra,

        // Main payment status

        status: isAutomatic
          ? "قيد التنفيذ"
          : "جاري التسديد",

        // Payment mode

        paymentMode: isAutomatic
          ? "automatic"
          : "manual",

        // Automation provider

        automationProvider:
          automation?.provider || null,

        // Automation status

        automationStatus: isAutomatic
          ? "pending"
          : "not_requested",

        automationReason: null,
      });

      await payment.save({ session });
    });

    // ==========================================
    // 9. Record payment statistics
    // ==========================================

    try {
      await recordPaymentStats(payment, 1);
    } catch (err) {
      console.error(
        "Payment statistics error:",
        err.name
      );
    }

    // ==========================================
    // 10. Invalidate cache
    // ==========================================

    try {
      await invalidatePaymentCache();
    } catch (err) {
      console.error(
        "Payment cache error:",
        err.name
      );
    }

    // ==========================================
    // 11. Emit Socket.io updates
    // ==========================================

    try {
      await emitPendingPayments(req);
    } catch (err) {
      console.error(
        "Payment socket error:",
        err.name
      );
    }

    // ==========================================
    // 12. Payment logs
    // ==========================================

    console.log("Payment created:", {
      id: payment._id.toString(),
      company: payment.company,
      amount: payment.amount,
      calculatedAmount: payment.calculatedAmount,
      status: payment.status,
      paymentMode: payment.paymentMode,
      automationStatus: payment.automationStatus,
    });

    // ==========================================
    // 13. Return response
    // ==========================================

    return res.status(200).json({
      message: "تمت العملية بنجاح",

      newBalance: debited.balance,

      payment,

      paymentMode: payment.paymentMode,

      automationStatus: payment.automationStatus,
    });

  } catch (err) {
    console.error("Internet payment error:", {
      name: err.name,
      message: err.message,
      stack: err.stack,
    });

    if (
      err.hasErrorLabel?.(
        "UnknownTransactionCommitResult"
      )
    ) {
      return res.status(503).json({
        message:
          "نتيجة تسجيل الطلب غير مؤكدة، يرجى مراجعة الطلب قبل إعادة المحاولة",
        paymentId: paymentId.toString(),
      });
    }

    return res.status(err.statusCode || 500).json({
      message: err.statusCode
        ? err.message
        : "حدث خطأ أثناء العملية",
    });

  } finally {
    if (session) {
      await session.endSession();
    }
  }
});

router.post('/adminPayInternet', async (req, res) => {
  try {
    const {
      landline,
      company,
      speed,
      amount,
      email,
      paymentType,
      calculatedAmount,
      extra: bodyExtra,
      ...extraFields
    } = req.body;
    const extra = normalizeExtra(bodyExtra, extraFields);

    if (!landline || !company || !speed || !amount) {
      return res.status(400).json({ message: 'البيانات غير مكتملة' });
    }

    if (isLegacyProWaveDirectTopUpPayment({ landline, company, speed, extra })) {
      return res.status(400).json({
        message: PROWAVE_DIRECT_TOPUP_ONLY_MESSAGE,
      });
    }

    // جلب حساب الأدمن
    const user = await User.findOne({ email: 'daheradmin' });
    if (!user) {
      return res.status(404).json({ message: 'حساب الأدمن غير موجود' });
    }

    // تسجيل العملية
    const payment = new Payment({
      user: user._id, // ✅ ObjectId صحيح
      landline,
      company,
      speed,
      amount,
      calculatedAmount,
      paymentType,
      email,
      status: 'جاري التسديد',
      extra,
    });

    await payment.save();
    await recordPaymentStats(payment, 1);
    await invalidatePaymentCache();

    await emitPendingPayments(req);

    res.status(200).json({
      message: 'تمت العملية بنجاح',
    });
  } catch (err) {
    console.error('❌ خطأ أثناء تسديد الإنترنت:', err);
    res.status(500).json({
      message: 'حدث خطأ أثناء العملية',
      error: err.message,
    });
  }
});

router.post('/save-number', authMiddleware, async (req, res) => {
  try {
    const formData = req.body;
    const num = Number(formData.amount);
    calculatedAmount = num + num * 0.05;
    console.log(calculatedAmount);
    const userId = req.user.id;
    const newNumber = new saveNumber({
      user: userId,
      landline: formData.number,
      company: formData.company,
      speed: formData.speed,
      amount: formData.amount,
      email: formData.email,
      date: formData.date,
      calculatedAmount,
    });
    await newNumber.save();
    res.status(201).json({ message: 'تم حفظ الرقم بنجاح' });
  } catch (err) {
    console.error('❌ خطأ أثناء حفظ الرقم:', err);
    res.status(500).json({ message: 'حدث خطأ أثناء العملية' });
  }
});

router.get('/save-number', async (req, res) => {
  const email = req.query;
  try {
    const payment = await saveNumber
      .find(email)
      .select(
        'landline company speed email amount paymentType status note createdAt date user'
      )
      .sort({ date: -1 })
      .lean();
    res.status(201).json(payment);
  } catch {
    res.status(401).json('error');
  }
});

router.post('/pay-selected', authMiddleware, async (req, res) => {
  try {
    const userId = req.user.id;
    const { email, selectedData } = req.body;
    console.log(req.body);

    if (!Array.isArray(selectedData) || selectedData.length === 0) {
      return res
        .status(400)
        .json({ message: 'selectedData يجب أن تكون مصفوفة غير فارغة' });
    }

    // selectedData: مصفوفة كائنات محفوظة تحتوي على بيانات الرقم
    const docsToCreate = selectedData
      .map((item) => ({
        user: userId,
        landline: item?.landline != null ? String(item.landline) : undefined,
        company: item?.company,
        speed: item?.speed,
        email: item?.email ?? email ?? '',
        amount: item?.amount,
        calculatedAmount: item?.calculatedAmount,
        paymentType: item?.paymentType ?? 'cash',
        status: 'جاري التسديد',
        extra: item?.extra || {},
      }))
      .filter((doc) => !!doc.landline);

    if (docsToCreate.length === 0) {
      return res
        .status(400)
        .json({ message: 'لا توجد عناصر صالحة للإنشاء (landline مفقود)' });
    }

    const blockedDirectTopUpDoc = docsToCreate.find((doc) =>
      isLegacyProWaveDirectTopUpPayment(doc)
    );
    if (blockedDirectTopUpDoc) {
      return res.status(400).json({
        message: PROWAVE_DIRECT_TOPUP_ONLY_MESSAGE,
      });
    }

    let totalAmount = 0;
    docsToCreate.forEach((doc) => {
      totalAmount += parseFloat((doc.amount * 1.05).toFixed(2));
    });

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ message: 'المستخدم غير موجود' });
    }

    if (user.balance < totalAmount) {
      return res
        .status(400)
        .json({ message: 'الرصيد غير كافٍ لإتمام العملية' });
    }

    // خصم الرصيد
    const debited = await User.findOneAndUpdate(
      { _id: userId, balance: { $gte: totalAmount } },
      { $inc: { balance: -totalAmount } }, { new: true }
    );
    if (!debited) return res.status(400).json({ message: 'الرصيد غير كافٍ لإتمام العملية' });

    const created = await Payment.insertMany(docsToCreate, { ordered: false });
    await Promise.all(created.map((payment) => recordPaymentStats(payment, 1)));
    await invalidatePaymentCache();

    // تحديث قائمة العمليات المعلقة عبر Socket.IO إن وجدت
    await emitPendingPayments(req);

    return res.status(201).json({
      message: 'تم إنشاء المدفوعات',
      count: created.length,
      payments: created,
    });
  } catch (err) {
    res.status(401).json(err);
  }
});

router.put('/save-number/:id', authMiddleware, async (req, res) => {
  const id = req.params.id;
  const { landline, company, date, amount } = req.body;
  try {
    const updatePayment = await saveNumber.findByIdAndUpdate(
      id,
      {
        landline: landline,
        company: company,
        amount: amount,
        date: date,
      },
      { new: true }
    );
    res.status(201).json('done');
  } catch (err) {
    res.status(401).json(err);
  }
});

router.delete('/save-number/:id', authMiddleware, async (req, res) => {
  const id = req.params.id;
  try {
    await saveNumber.findByIdAndDelete(id);
    res.status(201).json('done');
  } catch (err) {
    res.status(401).json(err);
  }
});
module.exports = router;
