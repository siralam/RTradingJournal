import { createContext, useContext, useState, ReactNode } from 'react';
import i18n from '../i18n';
import { ConfirmDialog } from './ConfirmDialog';
import {
  AlertCircle,
  CheckCircle2,
  Info,
  AlertTriangle,
  Trash2,
} from 'lucide-react';

interface DialogConfig {
  title?: string;
  message: string;
  primaryButton?: {
    label: string;
    variant?: 'default' | 'destructive';
  };
  secondaryButton?: {
    label: string;
  };
  showCancel?: boolean;
  cancelLabel?: string;
  image?: string;
  icon?: 'success' | 'error' | 'warning' | 'info' | 'delete' | ReactNode;
}

interface DialogContextType {
  alert: (message: string, title?: string) => Promise<void>;
  confirm: (message: string, title?: string) => Promise<boolean>;
  showDialog: (config: DialogConfig) => Promise<boolean>;
  success: (message: string, title?: string) => Promise<void>;
  error: (message: string, title?: string) => Promise<void>;
}

const DialogContext = createContext<DialogContextType | undefined>(undefined);

export function DialogProvider({ children }: { children: ReactNode }) {
  // NOTE: use i18n.t directly rather than useTranslation's closured t so that
  // dialogs opened immediately after i18n.changeLanguage (e.g. the success
  // toast after saving a new preferred language) render in the new language.
  const t = (key: string) => i18n.t(key);
  const [isOpen, setIsOpen] = useState(false);
  const [config, setConfig] = useState<DialogConfig>({ message: '' });
  const [resolver, setResolver] = useState<((value: boolean) => void) | null>(
    null,
  );

  const getIconComponent = (
    icon?: 'success' | 'error' | 'warning' | 'info' | 'delete' | ReactNode,
  ) => {
    if (!icon) return undefined;
    if (typeof icon !== 'string') return icon;

    switch (icon) {
      case 'success':
        return <CheckCircle2 className="w-8 h-8 text-green-600" />;
      case 'error':
        return <AlertCircle className="w-8 h-8 text-red-600" />;
      case 'warning':
        return <AlertTriangle className="w-8 h-8 text-yellow-600" />;
      case 'info':
        return <Info className="w-8 h-8 text-blue-600" />;
      case 'delete':
        return <Trash2 className="w-8 h-8 text-red-600" />;
      default:
        return undefined;
    }
  };

  const showDialog = (dialogConfig: DialogConfig): Promise<boolean> => {
    return new Promise((resolve) => {
      setConfig(dialogConfig);
      setResolver(() => resolve);
      setIsOpen(true);
    });
  };

  const alert = (message: string, title?: string): Promise<void> => {
    return showDialog({
      title,
      message,
      primaryButton: { label: t('common.ok') },
    }).then(() => {});
  };

  const confirm = (message: string, title?: string): Promise<boolean> => {
    return showDialog({
      title: title || t('common.confirm'),
      message,
      primaryButton: { label: t('common.confirm') },
      showCancel: true,
    });
  };

  const success = (message: string, title?: string): Promise<void> => {
    return showDialog({
      title: title || t('common.success'),
      message,
      icon: 'success',
      primaryButton: { label: t('common.ok') },
    }).then(() => {});
  };

  const error = (message: string, title?: string): Promise<void> => {
    return showDialog({
      title: title || t('common.error'),
      message,
      icon: 'error',
      primaryButton: { label: t('common.ok') },
    }).then(() => {});
  };

  const handlePrimaryClick = () => {
    if (resolver) resolver(true);
    setIsOpen(false);
  };

  const handleSecondaryClick = () => {
    if (resolver) resolver(false);
    setIsOpen(false);
  };

  const handleCancel = () => {
    if (resolver) resolver(false);
    setIsOpen(false);
  };

  const handleOpenChange = (open: boolean) => {
    if (!open && resolver) {
      resolver(false);
    }
    setIsOpen(open);
  };

  return (
    <DialogContext.Provider
      value={{ alert, confirm, showDialog, success, error }}
    >
      {children}
      <ConfirmDialog
        open={isOpen}
        onOpenChange={handleOpenChange}
        title={config.title}
        message={config.message}
        primaryButton={
          config.primaryButton
            ? {
                label: config.primaryButton.label,
                onClick: handlePrimaryClick,
                variant: config.primaryButton.variant,
              }
            : undefined
        }
        secondaryButton={
          config.secondaryButton
            ? {
                label: config.secondaryButton.label,
                onClick: handleSecondaryClick,
              }
            : undefined
        }
        showCancel={config.showCancel}
        cancelLabel={config.cancelLabel}
        image={config.image}
        icon={getIconComponent(config.icon)}
      />
    </DialogContext.Provider>
  );
}

export function useDialog() {
  const context = useContext(DialogContext);
  if (!context) {
    throw new Error('useDialog must be used within a DialogProvider');
  }
  return context;
}
