import { Router } from 'express';
import {
  getPublicProducts,
  getPublicProductById,
  getPublicCategories,
  getPublicBrands,
  getPublicVehicles,
} from '../controllers/public/catalog.controller';

const router = Router();

// Semua route publik — TANPA middleware auth
router.get('/products', getPublicProducts);
router.get('/products/:id', getPublicProductById);
router.get('/categories', getPublicCategories);
router.get('/brands', getPublicBrands);
router.get('/vehicles', getPublicVehicles);

export default router;