import { Router } from 'express';
import { authMiddleware, adminMiddleware } from '../middleware/auth.middleware';

// ---------- Master Data Controllers ----------
import {
  createCategory, getCategories, getCategoryById, updateCategory, deleteCategory,
} from '../controllers/admin/categories.controller';
import {
  createBrand, getBrands, getBrandById, updateBrand, deleteBrand,
} from '../controllers/admin/brands.controller';
import {
  createVehicle, getVehicles, getVehicleById, updateVehicle, deleteVehicle,
} from '../controllers/admin/vehicles.controller';
import {
  createProduct, getProducts, getProductById, updateProduct, deleteProduct,
} from '../controllers/admin/products.controller';

// ---------- Orders Controller ----------
import { getAllOrders, updateOrderStatus } from '../controllers/admin/orders.controller';

const router = Router();

// Semua route di file ini butuh: login + role admin
router.use(authMiddleware);
router.use(adminMiddleware);

// ---------- Categories ----------
router.post('/categories', createCategory);
router.get('/categories', getCategories);
router.get('/categories/:id', getCategoryById);
router.put('/categories/:id', updateCategory);
router.delete('/categories/:id', deleteCategory);

// ---------- Brands ----------
router.post('/brands', createBrand);
router.get('/brands', getBrands);
router.get('/brands/:id', getBrandById);
router.put('/brands/:id', updateBrand);
router.delete('/brands/:id', deleteBrand);

// ---------- Vehicles ----------
router.post('/vehicles', createVehicle);
router.get('/vehicles', getVehicles);
router.get('/vehicles/:id', getVehicleById);
router.put('/vehicles/:id', updateVehicle);
router.delete('/vehicles/:id', deleteVehicle);

// ---------- Products ----------
router.post('/products', createProduct);
router.get('/products', getProducts);
router.get('/products/:id', getProductById);
router.put('/products/:id', updateProduct);
router.delete('/products/:id', deleteProduct);

// ---------- Orders (admin) ----------
router.get('/orders', getAllOrders);
router.put('/orders/:id/status', updateOrderStatus);

export default router;