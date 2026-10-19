import { ReactNode } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './ds-primitives/alert-dialog';
import { ImageWithFallback } from './figma/ImageWithFallback';

interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  message: string;
  primaryButton?: {
    label: string;
    onClick: () => void;
    variant?: 'default' | 'destructive';
  };
  secondaryButton?: {
    label: string;
    onClick: () => void;
  };
  showCancel?: boolean;
  cancelLabel?: string;
  image?: string;
  icon?: ReactNode;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  message,
  primaryButton = { label: 'OK', onClick: () => onOpenChange(false) },
  secondaryButton,
  showCancel = false,
  cancelLabel = 'Cancel',
  image,
  icon,
}: ConfirmDialogProps) {
  const handlePrimaryClick = () => {
    primaryButton.onClick();
    onOpenChange(false);
  };

  const handleSecondaryClick = () => {
    secondaryButton?.onClick();
    onOpenChange(false);
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="max-w-md">
        <AlertDialogHeader>
          {image && (
            <div className="mb-4 flex justify-center">
              <ImageWithFallback
                src={image}
                alt="Dialog illustration"
                className="w-32 h-32 object-contain"
              />
            </div>
          )}
          {icon && (
            <div className="mb-4 flex justify-center">
              <div className="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center">
                {icon}
              </div>
            </div>
          )}
          {title && <AlertDialogTitle>{title}</AlertDialogTitle>}
          <AlertDialogDescription className="text-base">
            {message}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="flex-col sm:flex-row gap-2">
          {showCancel && (
            <AlertDialogCancel onClick={() => onOpenChange(false)}>
              {cancelLabel}
            </AlertDialogCancel>
          )}
          {secondaryButton && (
            <AlertDialogCancel onClick={handleSecondaryClick}>
              {secondaryButton.label}
            </AlertDialogCancel>
          )}
          <AlertDialogAction
            onClick={handlePrimaryClick}
            className={
              primaryButton.variant === 'destructive'
                ? 'bg-destructive-fill hover:bg-destructive-fill-hover'
                : ''
            }
          >
            {primaryButton.label}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// Hook for easier usage
export function useConfirmDialog() {
  return {
    // Simple alert
    alert: (_message: string, _title?: string) => {
      return new Promise<void>((_resolve) => {
        // Placeholder — actual rendering happens via DialogProvider context
      });
    },
    // Confirmation dialog
    confirm: (_message: string, _title?: string) => {
      return new Promise<boolean>((_resolve) => {
        // Placeholder — actual rendering happens via DialogProvider context
      });
    },
  };
}
