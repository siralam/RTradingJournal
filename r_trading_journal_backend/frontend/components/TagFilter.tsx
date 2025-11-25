import { useState, useRef, useEffect } from 'react'
import { Tag } from '../types'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from './ui/sheet'
import { Filter, X, Check } from 'lucide-react'
import { Input } from './ui/input'
import { ScrollArea } from './ui/scroll-area'

interface TagFilterProps {
  tags: Tag[]
  selectedTags: string[]
  onToggleTagFilter: (tagId: string) => void
  onClearFilters: () => void
}

export function TagFilter({ tags, selectedTags, onToggleTagFilter, onClearFilters }: TagFilterProps) {
  const [searchQuery, setSearchQuery] = useState('')
  const [mobileOpen, setMobileOpen] = useState(false)
  const [desktopOpen, setDesktopOpen] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  const filteredTags = tags.filter(tag =>
    tag.name.toLowerCase().includes(searchQuery.toLowerCase())
  )

  const activeCount = selectedTags.length

  // Close dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        dropdownRef.current &&
        buttonRef.current &&
        !dropdownRef.current.contains(event.target as Node) &&
        !buttonRef.current.contains(event.target as Node)
      ) {
        console.log('Clicked outside, closing dropdown')
        setDesktopOpen(false)
      }
    }

    if (desktopOpen) {
      console.log('Adding click listener')
      document.addEventListener('mousedown', handleClickOutside)
      return () => {
        console.log('Removing click listener')
        document.removeEventListener('mousedown', handleClickOutside)
      }
    }
  }, [desktopOpen])

  const handleButtonClick = () => {
    console.log('Button clicked, current state:', desktopOpen)
    setDesktopOpen(!desktopOpen)
    console.log('New state will be:', !desktopOpen)
  }

  return (
    <>
      {/* Desktop Custom Dropdown */}
      <div className="hidden md:block relative">
        <Button
          ref={buttonRef}
          variant="outline"
          size="sm"
          onClick={handleButtonClick}
          className={`h-9 gap-2 ${activeCount > 0 ? 'border-primary' : ''}`}
        >
          <Filter className="w-4 h-4" />
          <span>Tags</span>
          {activeCount > 0 && (
            <Badge 
              variant="secondary" 
              className="ml-1 h-5 px-1.5 text-xs bg-primary text-primary-foreground"
            >
              {activeCount}
            </Badge>
          )}
        </Button>
        
        {/* Custom Dropdown Content */}
        {desktopOpen && (
          <div
            ref={dropdownRef}
            className="absolute right-0 top-full mt-2 w-80 bg-white rounded-lg shadow-lg border border-gray-200 p-4 z-[9999]"
            style={{
              position: 'absolute',
              backgroundColor: 'white',
              boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)'
            }}
          >
            <div className="space-y-2 mb-3">
              <h4 className="text-sm font-medium">Filter by Tags</h4>
              <p className="text-xs text-muted-foreground">
                Select one or more tags to filter positions
              </p>
            </div>
            
            <div className="space-y-3">
              {/* Search */}
              <div className="relative">
                <Input
                  placeholder="Search tags..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-9"
                />
              </div>

              {/* Clear All Button */}
              {activeCount > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onClearFilters}
                  className="w-full h-8 text-xs"
                >
                  <X className="w-3 h-3 mr-1.5" />
                  Clear All ({activeCount})
                </Button>
              )}

              {/* Tag List */}
              <div className="max-h-[320px] overflow-y-auto pr-3">
                <div className="space-y-1.5">
                  {filteredTags.length > 0 ? (
                    filteredTags.map(tag => {
                      const isSelected = selectedTags.includes(tag.id)
                      return (
                        <button
                          key={tag.id}
                          onClick={() => onToggleTagFilter(tag.id)}
                          className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg transition-all hover:bg-accent ${
                            isSelected ? 'bg-accent' : ''
                          }`}
                        >
                          <div className="flex items-center gap-2.5">
                            <div
                              className="w-3 h-3 rounded-full flex-shrink-0"
                              style={{ backgroundColor: tag.color }}
                            />
                            <span className="text-sm text-foreground">{tag.name}</span>
                          </div>
                          {isSelected && (
                            <Check className="w-4 h-4 text-primary flex-shrink-0" />
                          )}
                        </button>
                      )
                    })
                  ) : (
                    <div className="text-center py-8 text-muted-foreground text-sm">
                      No tags found
                    </div>
                  )}
                </div>
              </div>

              {/* Summary */}
              {tags.length > 0 && (
                <div className="pt-2 border-t text-xs text-muted-foreground">
                  {activeCount === 0 ? (
                    'Showing all positions'
                  ) : (
                    `Filtering by ${activeCount} tag${activeCount > 1 ? 's' : ''}`
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Mobile Sheet */}
      <div className="md:hidden">
        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className={`h-8 gap-1.5 ${activeCount > 0 ? 'border-primary' : ''}`}
            >
              <Filter className="w-3.5 h-3.5" />
              {activeCount > 0 && (
                <Badge 
                  variant="secondary" 
                  className="h-4 px-1 text-xs bg-primary text-primary-foreground"
                >
                  {activeCount}
                </Badge>
              )}
            </Button>
          </SheetTrigger>
          <SheetContent side="bottom" className="rounded-t-2xl p-0">
            <div className="px-4 pt-6 pb-8">
              <SheetHeader className="mb-4">
                <SheetTitle>Filter by Tags</SheetTitle>
              </SheetHeader>
              
              <div className="space-y-3">
                {/* Search */}
                <div className="relative">
                  <Input
                    placeholder="Search tags..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="h-9"
                  />
                </div>

                {/* Clear All Button */}
                {activeCount > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={onClearFilters}
                    className="w-full h-8 text-xs"
                  >
                    <X className="w-3 h-3 mr-1.5" />
                    Clear All ({activeCount})
                  </Button>
                )}

                {/* Tag List */}
                <ScrollArea className="h-[280px] pr-3">
                  <div className="space-y-1.5">
                    {filteredTags.length > 0 ? (
                      filteredTags.map(tag => {
                        const isSelected = selectedTags.includes(tag.id)
                        return (
                          <button
                            key={tag.id}
                            onClick={() => onToggleTagFilter(tag.id)}
                            className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg transition-all hover:bg-accent ${
                              isSelected ? 'bg-accent' : ''
                            }`}
                          >
                            <div className="flex items-center gap-2.5">
                              <div
                                className="w-3 h-3 rounded-full flex-shrink-0"
                                style={{ backgroundColor: tag.color }}
                              />
                              <span className="text-sm text-foreground">{tag.name}</span>
                            </div>
                            {isSelected && (
                              <Check className="w-4 h-4 text-primary flex-shrink-0" />
                            )}
                          </button>
                        )
                      })
                    ) : (
                      <div className="text-center py-8 text-muted-foreground text-sm">
                        No tags found
                      </div>
                    )}
                  </div>
                </ScrollArea>

                {/* Summary */}
                {tags.length > 0 && (
                  <div className="pt-2 border-t text-xs text-muted-foreground">
                    {activeCount === 0 ? (
                      'Showing all positions'
                    ) : (
                      `Filtering by ${activeCount} tag${activeCount > 1 ? 's' : ''}`
                    )}
                  </div>
                )}
              </div>
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </>
  )
}
