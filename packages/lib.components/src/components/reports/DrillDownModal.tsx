import React from 'react';
import { Modal } from '../ui/Modal';

/**
 * ADS-105: Detail view shown when a widget supports drill-down and
 * the user clicks it. The contents are caller-provided so each app
 * can wire its own data source.
 *
 * Built on the shared `Modal`, so it gets the same stacking above sticky
 * headers, focus trap, scroll lock and Escape / close-button / overlay
 * dismissal as every other dialog.
 */

export type DrillDownModalProps = {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
};

export const DrillDownModal: React.FC<DrillDownModalProps> = ({ title, onClose, children }) => (
  <Modal isOpen onClose={onClose} title={title} size='lg'>
    {children}
  </Modal>
);
