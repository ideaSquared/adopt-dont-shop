import React from 'react';
import { Toaster } from '@adopt-dont-shop/lib.components';

// On phones the Toaster stacks toasts full width at the bottom, above the safe-area inset (which it
// adds itself). The full-screen review dialog, the pet form and the settings Save bar all pin their
// buttons to the bottom, and the tallest of them (the dialog footer) is 85px, so start the stack
// above that. Without it a toast covers the pinned buttons for its whole life.
export const PINNED_BAR_CLEARANCE = '5.5rem';

export const AppToaster: React.FC = () => <Toaster mobileBottomOffset={PINNED_BAR_CLEARANCE} />;
