import type { Tool } from '../tool.js';
import { addToCart } from './addToCart.js';
import { cancelOrder } from './cancelOrder.js';
import { clearCart } from './clearCart.js';
import { getMenu } from './getMenu.js';
import { getOrderHistory } from './getOrderHistory.js';
import { getProfile } from './getProfile.js';
import { placeOrder } from './placeOrder.js';
import { previewOrder } from './previewOrder.js';
import { removeFromCart } from './removeFromCart.js';
import { searchRestaurants } from './searchRestaurants.js';
import { trackOrder } from './trackOrder.js';
import { updateCartItem } from './updateCartItem.js';
import { viewCart } from './viewCart.js';

/** In the order a model would use them. */
export const TOOLS: readonly Tool[] = [
  getProfile,
  searchRestaurants,
  getMenu,
  addToCart,
  updateCartItem,
  removeFromCart,
  clearCart,
  viewCart,
  previewOrder,
  placeOrder,
  trackOrder,
  cancelOrder,
  getOrderHistory,
];
