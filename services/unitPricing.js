const categories = [1.92, 2.88, 3.84, 4.8, 5.76, 9.61, 20.19, 23.07, 24.03, 25.96, 30.76, 40.38, 45.19, 48.07, 52.88, 62.5, 68.26, 72.11, 77.88, 81.73, 86.53, 96.15, 100.96, 105.76, 115.38, 125.0, 130.76, 144.23, 160.57, 163.46, 173.07, 183.65, 192.3, 211.53, 240.38, 288.46, 317.3, 370.19, 432.69, 480.76, 576.92, 625.0, 721.15, 769.23, 951.92, 1057.69, 1250.0, 1923.07, 2115.38, 2403.84, 3846.15];
function carrierFor(company) {
  if (company === 'تحويل وحدات MTN') return 'mtn';
  if (company === 'تحويل وحدات سريتل' || company === 'تحويل وحدات سيريتل') return 'syriatel';
  return null;
}
function unitCost(carrier, amount, phone) {
  if (typeof phone !== 'string' || !/^09\d{8}$/.test(phone)) return null;
  const valid = carrier === 'mtn' ? Number.isInteger(amount) && amount >= 10 &&
    amount <= 20000 && amount % 10 === 0 : carrier === 'syriatel' && categories.includes(amount);
  // Preserve the existing PayInternet price including its rounding.
  return valid ? Number((amount * 1.075).toFixed(2)) : null;
}
module.exports = { categories, carrierFor, unitCost };
