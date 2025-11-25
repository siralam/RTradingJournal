import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'
import { FileSpreadsheet, Sparkles } from 'lucide-react'

interface ImportDataDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function ImportDataDialog({ open, onOpenChange }: ImportDataDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Import Portfolio Data</DialogTitle>
          <DialogDescription>
            Choose how you'd like to import your data
          </DialogDescription>
        </DialogHeader>
        
        <div className="grid gap-4 py-4">
          {/* CSV Upload Option */}
          <button
            onClick={() => {
              // TODO: Implement CSV upload
              console.log('CSV upload clicked')
            }}
            className="flex items-start gap-4 p-4 rounded-lg border border-gray-300 hover:border-primary hover:bg-primary/5 transition-all text-left group"
          >
            <div className="w-12 h-12 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0 group-hover:bg-primary/20 transition-colors">
              <FileSpreadsheet className="w-6 h-6 text-primary" />
            </div>
            <div className="flex-1">
              <h3 className="text-foreground mb-1">Upload CSV File</h3>
              <p className="text-sm text-muted-foreground">
                Import transactions from a CSV or Excel file with a predefined format
              </p>
            </div>
          </button>

          {/* AI Import Option */}
          <button
            onClick={() => {
              // TODO: Implement AI import
              console.log('AI import clicked')
            }}
            className="flex items-start gap-4 p-4 rounded-lg border border-gray-300 hover:border-primary hover:bg-primary/5 transition-all text-left group"
          >
            <div className="w-12 h-12 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0 group-hover:bg-primary/20 transition-colors">
              <Sparkles className="w-6 h-6 text-primary" />
            </div>
            <div className="flex-1">
              <h3 className="text-foreground mb-1">Use AI Assistant</h3>
              <p className="text-sm text-muted-foreground">
                Let AI help you structure and import data from any format
              </p>
            </div>
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
