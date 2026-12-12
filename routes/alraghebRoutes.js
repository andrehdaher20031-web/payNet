const express = require("express");
const router = express.Router();
const alraghebController = require("../controllers/alraghebController");
const authMiddleware = require('../middleware/authMiddleware');
const requireAdmin = require('../middleware/requireAdmin');
const requireChatApplications = require('../middleware/requireChatApplications');
const requireGamePurchases = require('../middleware/requireGamePurchases');

router.use(authMiddleware);
router.get('/games/products', requireGamePurchases, alraghebController.getGameProducts);
router.get('/games/products/:productId', requireGamePurchases, alraghebController.getGameProduct);
router.get('/games/content/:categoryId', requireGamePurchases, alraghebController.getGameContent);
router.post('/games/quote', alraghebController.gameQuote);
router.post('/games/order', alraghebController.gameOrder);
router.get('/games/orders', alraghebController.gameOrderList);
router.get('/games/orders/:id', alraghebController.gameOrderDetail);
router.get('/profile', requireAdmin, alraghebController.getProfile);
router.get('/products', requireChatApplications, alraghebController.getProducts);
router.get('/products/:productId', requireChatApplications, alraghebController.getProduct);
router.get('/content/:categoryId', requireChatApplications, alraghebController.getContent);
router.post('/quote', requireChatApplications, alraghebController.quote);
router.post('/order', alraghebController.order);
router.get('/orders', alraghebController.orderList);
router.get('/orders/:id', alraghebController.orderDetail);

module.exports = router;
