const mongoose = require("mongoose");

const paymentSchema = new mongoose.Schema({
  unitKey: { type: String, unique: true, sparse: true },
  unitCarrier: String,
  unitCheckAfter: Date,
  unitPermitHash: { type:String, select:false },
  unitReviewReady: Boolean,
  landline: String,
  company: String,
  speed: String,
  email: String,
  amount: Number,
  calculatedAmount: Number,

  paymentType: {
    type: String,
    enum: ["cash", "credit"],
    default: "cash",
  },

  status: {
    type: String,
    enum: [
      "جاري التسديد",
      "تم التسديد",
      "غير مسددة",
      "بدء التسديد",
      "قيد التنفيذ",
      "قيد التنفيذ لدى Prowave",
    ],
    default: "جاري التسديد",
  },

  // =============================
  // Automation
  // =============================

  paymentMode: {
    type: String,
    enum: ["manual", "automatic"],
    default: "manual",
  },

  automationProvider: {
    type: String,
    default: null,
  },

  automationStatus: {
    type: String,
    enum: [
      "not_requested",
      "pending",
      "processing",
      "completed",
      "manual_required",
      "verification_required",
    ],
    default: "not_requested",
  },

  automationReason: {
    type: String,
    default: null,
  },

  automationClaimId: {
    type: String,
    default: null,
  },

  automationStartedAt: {
    type: Date,
    default: null,
  },

  automationCompletedAt: {
    type: Date,
    default: null,
  },

  receiptNumber: {
    type: String,
    default: null,
  },

  recordNumber: {
    type: String,
    default: null,
  },

  companyBalanceStatus: {
    type: String,
    enum: [
        "not_requested",
        "pending",
        "processing",
        "completed",
        "verification_required",
    ],
    default: "not_requested",
},

companyBalanceReason: {
    type: String,
    default: null,
},

companyBalanceCompletedAt: {
    type: Date,
    default: null,
},

  // =============================
  // Existing Fields
  // =============================

  extra: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },

  note: {
    type: String,
    default: "",
  },

  createdAt: {
    type: Date,
    default: Date.now,
  },

  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
  },

}, {
  timestamps: {
    createdAt: false,
    updatedAt: true,
  },
});

// =============================
// Existing Indexes
// =============================

paymentSchema.index({ updatedAt: 1 });

paymentSchema.index({
  status: 1,
  createdAt: -1,
});

paymentSchema.index({
  user: 1,
  createdAt: -1,
});

paymentSchema.index({
  email: 1,
  createdAt: -1,
});

paymentSchema.index({
  company: 1,
  status: 1,
  createdAt: -1,
});

paymentSchema.index({
  user: 1,
  landline: 1,
  company: 1,
  speed: 1,
  amount: 1,
  email: 1,
  createdAt: -1,
});

// =============================
// Automation Indexes
// =============================

paymentSchema.index({
  automationStatus: 1,
  automationProvider: 1,
  createdAt: 1,
});

paymentSchema.index({
  automationStatus: 1,
  automationStartedAt: 1,
});

module.exports = mongoose.model(
  "Payment",
  paymentSchema
);
