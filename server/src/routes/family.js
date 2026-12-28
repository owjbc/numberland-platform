const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const familyController = require('../controllers/familyController');

// مسیرهای عمومی و کاربران
router.get('/plans', familyController.getPlans);
router.post('/orders', authController.authenticate, familyController.createOrder);
router.get('/my-orders', authController.authenticate, familyController.getMyOrders);

// مسیرهای مدیریت ادمین
router.get('/admin/overview', authController.authenticate, authController.requireAdmin, familyController.adminGetOverview);
router.post('/admin/plans', authController.authenticate, authController.requireAdmin, familyController.adminCreatePlan);
router.put('/admin/plans/:id', authController.authenticate, authController.requireAdmin, familyController.adminUpdatePlan);
router.patch('/admin/plans/:id/stock', authController.authenticate, authController.requireAdmin, familyController.adminAdjustStock);
router.delete('/admin/plans/:id', authController.authenticate, authController.requireAdmin, familyController.adminDeletePlan);
router.post('/admin/settings', authController.authenticate, authController.requireAdmin, familyController.adminUpdateSettings);

// عملیات مدیریت وضعیت سفارشات فمیلی
router.post('/admin/orders/:orderId/activate', authController.authenticate, authController.requireAdmin, familyController.adminActivateOrder);
router.post('/admin/orders/:orderId/approve-pro', authController.authenticate, authController.requireAdmin, familyController.adminApprovePro);
router.post('/admin/orders/:orderId/reject-pro', authController.authenticate, authController.requireAdmin, familyController.adminRejectPro);
router.post('/admin/orders/:orderId/approve-payment', authController.authenticate, authController.requireAdmin, familyController.adminApprovePayment);
router.post('/admin/orders/:orderId/reject-payment', authController.authenticate, authController.requireAdmin, familyController.adminRejectPayment);
router.post('/admin/orders/:orderId/extend-payment', authController.authenticate, authController.requireAdmin, familyController.adminExtendPayment);
router.post('/admin/orders/:orderId/restock', authController.authenticate, authController.requireAdmin, familyController.adminRestockOrder);
router.post('/admin/orders/:orderId/cancel', authController.authenticate, authController.requireAdmin, familyController.adminCancelOrder);
router.get('/admin/photo/:fileId', authController.authenticate, authController.requireAdmin, familyController.adminGetTelegramPhoto);

module.exports = router;
