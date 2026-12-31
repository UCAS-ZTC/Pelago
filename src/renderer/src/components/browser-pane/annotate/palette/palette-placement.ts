/** Re-exports shared floating placement math under the annotate palette names. */
export {
  FLOATING_BOTTOM_INSET_PX as PALETTE_BOTTOM_INSET_PX,
  FLOATING_EDGE_INSET_PX as PALETTE_EDGE_INSET_PX,
  FLOATING_HINT_LINE_PX as PALETTE_HINT_LINE_PX,
  FLOATING_TOOLTIP_OFFSET_PX as PALETTE_TOOLTIP_OFFSET_PX,
  clampFloatingOffset as clampPaletteOffset,
  floatingCanMoveY as paletteCanMoveY,
  floatingHintPlacement as paletteHintPlacement,
  floatingMaxTop as paletteMaxTop,
  floatingMeasuredLayout as paletteMeasuredLayout,
  floatingOffsetForRatio as paletteOffsetForRatio,
  floatingRatioForOffset as paletteRatioForOffset,
  floatingRatioPercent as paletteRatioPercent,
  floatingReanchor as paletteReanchor,
  floatingShownPosition as paletteShownPosition,
  floatingTooltipOffset as paletteTooltipOffset,
  floatingVerticalRatioForTop as paletteVerticalRatioForTop,
  sameFloatingLayout as samePaletteLayout,
  snapFloatingRatio as snapPaletteRatio,
  type FloatingLayout as PaletteLayout
} from '@/lib/overlay-interaction/floating-drag/floating-placement'
