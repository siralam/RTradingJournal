/**
 * Dialog System Examples
 *
 * This file demonstrates all the different ways to use the dialog system.
 * This is for reference only and not used in the application.
 */

import { useDialog } from './DialogProvider';
import { Button } from './ds-primitives/button';

export function DialogExamples() {
  const dialog = useDialog();

  // Example 1: Simple Alert
  const handleSimpleAlert = async () => {
    await dialog.alert('This is a simple alert message');
  };

  // Example 2: Alert with Title
  const handleAlertWithTitle = async () => {
    await dialog.alert('Your operation was completed successfully', 'Success');
  };

  // Example 3: Error Alert
  const handleErrorAlert = async () => {
    await dialog.error('Something went wrong. Please try again.', 'Error');
  };

  // Example 4: Success Alert
  const handleSuccessAlert = async () => {
    await dialog.success('Settings saved successfully!', 'Success');
  };

  // Example 5: Simple Confirmation
  const handleSimpleConfirm = async () => {
    const confirmed = await dialog.confirm('Are you sure you want to proceed?');
    console.log('User confirmed:', confirmed);
  };

  // Example 6: Delete Confirmation
  const handleDeleteConfirm = async () => {
    const confirmed = await dialog.showDialog({
      title: 'Delete Item',
      message:
        'Are you sure you want to delete this item? This action cannot be undone.',
      icon: 'delete',
      primaryButton: { label: 'Delete', variant: 'destructive' },
      showCancel: true,
    });

    if (confirmed) {
      console.log('Item deleted');
    }
  };

  // Example 7: Warning Dialog
  const handleWarningDialog = async () => {
    const confirmed = await dialog.showDialog({
      title: 'Warning',
      message: 'This action may have unintended consequences. Are you sure?',
      icon: 'warning',
      primaryButton: { label: 'Continue Anyway', variant: 'destructive' },
      showCancel: true,
      cancelLabel: 'Go Back',
    });

    console.log('User proceeded:', confirmed);
  };

  // Example 8: Info Dialog
  const handleInfoDialog = async () => {
    await dialog.showDialog({
      title: 'Information',
      message:
        'This feature is currently in beta. Some functionality may be limited.',
      icon: 'info',
      primaryButton: { label: 'Got it' },
    });
  };

  // Example 9: Dialog with Secondary Button
  const handleMultipleActions = async () => {
    const result = await dialog.showDialog({
      title: 'Save Changes?',
      message: 'You have unsaved changes. What would you like to do?',
      icon: 'warning',
      primaryButton: { label: 'Save' },
      secondaryButton: { label: 'Discard' },
      showCancel: true,
      cancelLabel: 'Keep Editing',
    });

    console.log('User action:', result);
  };

  // Example 10: Validation Error
  const handleValidationError = async () => {
    await dialog.error(
      'Please enter a valid email address',
      'Validation Error',
    );
  };

  return (
    <div className="space-y-4 p-6">
      <h2>Dialog System Examples</h2>

      <div className="grid grid-cols-2 gap-4">
        <Button onClick={handleSimpleAlert}>Simple Alert</Button>
        <Button onClick={handleAlertWithTitle}>Alert with Title</Button>
        <Button onClick={handleErrorAlert} variant="destructive">
          Error Alert
        </Button>
        <Button onClick={handleSuccessAlert}>Success Alert</Button>
        <Button onClick={handleSimpleConfirm}>Simple Confirm</Button>
        <Button onClick={handleDeleteConfirm} variant="destructive">
          Delete Confirm
        </Button>
        <Button onClick={handleWarningDialog}>Warning Dialog</Button>
        <Button onClick={handleInfoDialog}>Info Dialog</Button>
        <Button onClick={handleMultipleActions}>Multiple Actions</Button>
        <Button onClick={handleValidationError} variant="outline">
          Validation Error
        </Button>
      </div>
    </div>
  );
}
