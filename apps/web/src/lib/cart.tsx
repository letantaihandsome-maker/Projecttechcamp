'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import { FulfillmentType, ShiftType } from '@rental/shared';

export interface CartItem {
  modelId: number;
  name: string;
  slug: string;
  imageUrl: string;
  qty: number;
  minSlots: number;
  priceDay: number;
  priceHalfDay: number;
  priceWeek: number;
  depositAmount: number;
}

export interface AuthSession {
  accessToken: string;
  user: {
    id: number;
    email: string;
    fullName: string;
    role: string;
    emailVerified: boolean;
  };
}

interface CartState {
  items: CartItem[];
  startDate: string;
  startShift: ShiftType;
  slotCount: number;
  fulfillmentPickup: FulfillmentType;
  fulfillmentReturn: FulfillmentType;
  deliveryAddress: string;
  district: string;
  voucherCode: string;
  depositOnlineRatio: number;
  holdExpiresAt: number | null;
}

interface AppContextValue {
  cart: CartState;
  auth: AuthSession | null;
  setAuth: (session: AuthSession | null) => void;
  addToCart: (item: CartItem) => void;
  removeFromCart: (modelId: number) => void;
  updateCartSettings: (patch: Partial<CartState>) => void;
  clearCart: () => void;
  startHoldTimer: (seconds: number) => void;
}

const defaultDate = () => {
  const d = new Date(Date.now() + 2 * 86400_000);
  return d.toISOString().slice(0, 10);
};

const INITIAL_CART: CartState = {
  items: [],
  startDate: defaultDate(),
  startShift: 'MORNING',
  slotCount: 3, // default 1.5 days
  fulfillmentPickup: 'STORE_PICKUP',
  fulfillmentReturn: 'STORE_PICKUP',
  deliveryAddress: '',
  district: 'Quận 1',
  voucherCode: '',
  depositOnlineRatio: 0.5,
  holdExpiresAt: null,
};

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [cart, setCart] = useState<CartState>(INITIAL_CART);
  const [auth, setAuthState] = useState<AuthSession | null>(null);

  useEffect(() => {
    try {
      const savedCart = localStorage.getItem('tc_cart');
      if (savedCart) setCart({ ...INITIAL_CART, ...JSON.parse(savedCart) });
      const savedAuth = localStorage.getItem('tc_auth');
      if (savedAuth) setAuthState(JSON.parse(savedAuth));
    } catch {
      // ignore storage errors
    }
  }, []);

  const persistCart = (next: CartState) => {
    setCart(next);
    try {
      localStorage.setItem('tc_cart', JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const setAuth = (session: AuthSession | null) => {
    setAuthState(session);
    try {
      if (session) localStorage.setItem('tc_auth', JSON.stringify(session));
      else localStorage.removeItem('tc_auth');
    } catch {
      // ignore
    }
  };

  const addToCart = (item: CartItem) => {
    const existing = cart.items.find((i) => i.modelId === item.modelId);
    const nextItems = existing
      ? cart.items.map((i) => (i.modelId === item.modelId ? { ...i, qty: i.qty + item.qty } : i))
      : [...cart.items, item];
    persistCart({
      ...cart,
      items: nextItems,
      slotCount: Math.max(cart.slotCount, item.minSlots),
    });
  };

  const removeFromCart = (modelId: number) => {
    persistCart({ ...cart, items: cart.items.filter((i) => i.modelId !== modelId) });
  };

  const updateCartSettings = (patch: Partial<CartState>) => {
    persistCart({ ...cart, ...patch });
  };

  const clearCart = () => {
    persistCart({ ...INITIAL_CART, startDate: defaultDate() });
  };

  const startHoldTimer = (seconds: number) => {
    persistCart({ ...cart, holdExpiresAt: Date.now() + seconds * 1000 });
  };

  return (
    <AppContext.Provider
      value={{
        cart,
        auth,
        setAuth,
        addToCart,
        removeFromCart,
        updateCartSettings,
        clearCart,
        startHoldTimer,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useAppContext() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useAppContext must be used inside AppProvider');
  return ctx;
}
