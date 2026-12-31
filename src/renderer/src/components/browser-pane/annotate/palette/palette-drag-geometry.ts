/** Re-exports shared drag-rest, key-move, and measurement math under the annotate palette names. */
export {
  floatingBottomClearance as paletteBottomClearance,
  floatingDragRest as paletteDragRest,
  floatingKeyMove as paletteKeyMove,
  measureFloatingSizes as measurePaletteSizes,
  sameFloatingSizes as samePaletteSizes,
  type FloatingDragStart as PaletteDragStart,
  type FloatingSizes as PaletteSizes
} from '@/lib/overlay-interaction/floating-drag/floating-drag-geometry'
