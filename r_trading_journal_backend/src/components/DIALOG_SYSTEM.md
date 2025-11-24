# Dialog System Documentation

## Overview

This application uses a custom dialog system to replace browser `alert()` and `confirm()` calls with a well-designed, consistent UI component.

## Components

### DialogProvider
Wraps the entire application and provides dialog context to all components.

### ConfirmDialog
The underlying dialog component that handles display and user interaction.

## Usage

### 1. Import the hook
```tsx
import { useDialog } from './DialogProvider'
```

### 2. Use in your component
```tsx
export function MyComponent() {
  const dialog = useDialog()
  
  // Your component code
}
```

### 3. Available Methods

#### Simple Alert
```tsx
// Basic alert
await dialog.alert('Operation completed')

// Alert with title
await dialog.alert('Operation completed', 'Success')
```

#### Error Alert
```tsx
await dialog.error('Something went wrong', 'Error')
```

#### Success Alert
```tsx
await dialog.success('Settings saved successfully!', 'Success')
```

#### Confirmation Dialog
```tsx
const confirmed = await dialog.confirm('Are you sure?', 'Confirm Action')
if (confirmed) {
  // User clicked confirm
} else {
  // User clicked cancel or closed dialog
}
```

#### Custom Dialog
```tsx
const result = await dialog.showDialog({
  title: 'Delete Item',
  message: 'Are you sure you want to delete this item? This action cannot be undone.',
  icon: 'delete', // or 'success', 'error', 'warning', 'info', or custom ReactNode
  primaryButton: {
    label: 'Delete',
    variant: 'destructive' // or 'default'
  },
  secondaryButton: {
    label: 'Keep It'
  },
  showCancel: true,
  cancelLabel: 'Cancel',
  image: '/path/to/image.png' // optional custom image
})
```

## Built-in Icons

The dialog system includes these built-in icon types:
- `success` - Green checkmark circle
- `error` - Red alert circle
- `warning` - Yellow warning triangle
- `info` - Blue info circle
- `delete` - Red trash icon

You can also pass a custom React element as the icon.

## Features

### Required Props
- `message` - The dialog message (required)
- `primaryButton` - At least one action button (defaults to "OK")

### Optional Props
- `title` - Dialog title
- `secondaryButton` - Additional action button
- `showCancel` - Show cancel button
- `cancelLabel` - Custom cancel button text
- `image` - Display an image above the title
- `icon` - Display an icon above the title

### Button Variants
- `default` - Standard primary button style
- `destructive` - Red button for dangerous actions

## Migration from Browser Dialogs

### Before
```tsx
// Old way
if (confirm('Are you sure?')) {
  deleteItem()
}

alert('Item deleted!')
```

### After
```tsx
// New way
const confirmed = await dialog.confirm('Are you sure?')
if (confirmed) {
  await deleteItem()
  await dialog.success('Item deleted!')
}
```

## Complete Example

```tsx
import { useDialog } from './DialogProvider'

export function ItemManager() {
  const dialog = useDialog()
  
  const handleDelete = async (id: string) => {
    const confirmed = await dialog.showDialog({
      title: 'Delete Item',
      message: 'Are you sure you want to delete this item? This action cannot be undone.',
      icon: 'delete',
      primaryButton: { label: 'Delete', variant: 'destructive' },
      showCancel: true
    })
    
    if (!confirmed) return
    
    try {
      await deleteItem(id)
      await dialog.success('Item deleted successfully!')
    } catch (error) {
      await dialog.error('Failed to delete item. Please try again.')
    }
  }
  
  const handleSave = async () => {
    try {
      await saveItem()
      await dialog.success('Item saved successfully!')
    } catch (error) {
      await dialog.error('Failed to save item. Please try again.')
    }
  }
  
  return (
    // Component JSX
  )
}
```

## Styling

The dialog system uses Tailwind CSS and follows the application's design system. The dialog:
- Is centered on screen
- Has a maximum width for readability
- Includes smooth animations
- Is fully responsive
- Supports mobile and desktop layouts

## Accessibility

- Keyboard navigation supported
- Focus management handled automatically
- Escape key closes dialog
- Screen reader friendly
- ARIA attributes included
