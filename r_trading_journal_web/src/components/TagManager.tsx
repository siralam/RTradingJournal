import { useState } from 'react'
import { Tag } from '../types'
import { useCreateTag, useUpdateTag, useDeleteTag } from '../hooks'
import { useDialog } from './DialogProvider'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog'
import { Badge } from './ui/badge'
import { Plus, Pencil, Trash2, Tag as TagIcon } from 'lucide-react'

interface TagManagerProps {
  tags: Tag[]
}

const PRESET_COLORS = [
  '#3b82f6', // blue
  '#8b5cf6', // purple
  '#ec4899', // pink
  '#f59e0b', // amber
  '#10b981', // emerald
  '#06b6d4', // cyan
  '#6366f1', // indigo
  '#ef4444', // red
  '#14b8a6', // teal
  '#f97316', // orange
]

export function TagManager({ tags }: TagManagerProps) {
  const dialog = useDialog()
  const createTagMutation = useCreateTag()
  const updateTagMutation = useUpdateTag()
  const deleteTagMutation = useDeleteTag()
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [editingTag, setEditingTag] = useState<Tag | null>(null)
  const [name, setName] = useState('')
  const [color, setColor] = useState(PRESET_COLORS[0])
  const isSubmitting = createTagMutation.isPending || updateTagMutation.isPending

  const resetForm = () => {
    setName('')
    setColor(PRESET_COLORS[0])
    setEditingTag(null)
  }

  const handleOpenDialog = (tag?: Tag) => {
    if (tag) {
      setEditingTag(tag)
      setName(tag.name)
      setColor(tag.color)
    } else {
      resetForm()
    }
    setIsDialogOpen(true)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    try {
      if (editingTag) {
        await updateTagMutation.mutateAsync({ id: editingTag.id, data: { name, color } })
      } else {
        await createTagMutation.mutateAsync({ name, color })
      }

      setIsDialogOpen(false)
      resetForm()
    } catch (error) {
      console.error('Error saving tag:', error)
      dialog.error('Failed to save tag. Please try again.')
    }
  }

  const handleDelete = async (id: string) => {
    const confirmed = await dialog.showDialog({
      title: 'Delete Tag',
      message: 'Are you sure you want to delete this tag? It will be removed from all positions and transactions.',
      icon: 'warning',
      primaryButton: { label: 'Delete', variant: 'destructive' },
      showCancel: true
    })
    
    if (!confirmed) return

    try {
      await deleteTagMutation.mutateAsync(id)
    } catch (error) {
      console.error('Error deleting tag:', error)
      dialog.error('Failed to delete tag. Please try again.')
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex justify-between items-center">
          <div>
            <CardTitle>Tag Management</CardTitle>
            <CardDescription>Create and manage custom tags for portfolio segmentation</CardDescription>
          </div>
          <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
            <DialogTrigger asChild>
              <Button onClick={() => handleOpenDialog()} className="bg-primary hover:bg-primary/90">
                <Plus className="w-4 h-4 mr-2" />
                Create Tag
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{editingTag ? 'Edit Tag' : 'Create Tag'}</DialogTitle>
                <DialogDescription>
                  {editingTag ? 'Update tag details' : 'Define a new tag for organizing your positions'}
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="name">Tag Name</Label>
                  <Input
                    id="name"
                    placeholder="e.g., Growth, Value, Tech"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </div>

                <div className="space-y-2">
                  <Label>Color</Label>
                  <div className="grid grid-cols-5 gap-2">
                    {PRESET_COLORS.map(presetColor => (
                      <button
                        key={presetColor}
                        type="button"
                        className={`w-full h-10 rounded border-2 transition-all ${
                          color === presetColor ? 'border-gray-900 scale-110' : 'border-transparent'
                        }`}
                        style={{ backgroundColor: presetColor }}
                        onClick={() => setColor(presetColor)}
                      />
                    ))}
                  </div>
                  <div className="flex items-center gap-2 mt-2">
                    <Label htmlFor="customColor" className="text-sm">Custom:</Label>
                    <input
                      id="customColor"
                      type="color"
                      value={color}
                      onChange={(e) => setColor(e.target.value)}
                      className="w-20 h-8 rounded cursor-pointer"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>Preview</Label>
                  <div className="flex items-center gap-2">
                    <Badge
                      style={{ backgroundColor: color }}
                      className="text-white"
                    >
                      {name || 'Tag Name'}
                    </Badge>
                  </div>
                </div>

                <div className="flex gap-2 pt-4">
                  <Button type="submit" className="flex-1 bg-primary hover:bg-primary/90" disabled={isSubmitting}>
                    {isSubmitting ? 'Saving...' : editingTag ? 'Update' : 'Create'}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setIsDialogOpen(false)}
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>
        </div>
      </CardHeader>
      <CardContent>
        {tags.length > 0 ? (
          <div className="space-y-3">
            {tags.map(tag => (
              <div
                key={tag.id}
                className="flex items-center justify-between p-3 bg-gray-50 rounded-lg"
              >
                <div className="flex items-center gap-3">
                  <div
                    className="w-6 h-6 rounded"
                    style={{ backgroundColor: tag.color }}
                  />
                  <div>
                    <div>{tag.name}</div>
                    <div className="text-xs text-gray-500">
                      Created {new Date(tag.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                </div>
                <div className="flex gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => handleOpenDialog(tag)}
                  >
                    <Pencil className="w-4 h-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => handleDelete(tag.id)}
                  >
                    <Trash2 className="w-4 h-4 text-red-600" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-center py-12 text-gray-500">
            <TagIcon className="w-12 h-12 mx-auto mb-3 opacity-30" />
            <p>No tags created yet</p>
            <p className="text-sm mt-1">Create tags to organize and analyze your portfolio by strategy</p>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
