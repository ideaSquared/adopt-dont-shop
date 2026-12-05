import React from 'react';
import { Toaster } from '@adopt-dont-shop/lib.components';
import { vars } from '@adopt-dont-shop/lib.components/theme';

// BottomTabBar (phones) is `size.bottomNav` tall, so lift the phone toast stack above it. The
// Toaster adds the safe-area inset itself.
export const AppToaster: React.FC = () => <Toaster mobileBottomOffset={vars.size.bottomNav} />;
