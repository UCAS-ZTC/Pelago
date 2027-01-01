// Responsive 3-card Briefing Home layout: 1.48:1 wide, 1.23:1 narrow 2-column, and 1-column stack filling the first screen cleanly.
export function PelagoBriefingBoardLayout({
  decisions,
  recentResults,
  spend
}: {
  decisions: React.ReactNode
  recentResults: React.ReactNode
  spend: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      data-pelago-briefing-board=""
      className="@container/briefing-board flex min-h-0 flex-1 flex-col"
    >
      <div
        data-pelago-briefing-grid=""
        className="grid min-h-[max(38.75rem,calc(100dvh-9.75rem))] flex-1 grid-cols-1 gap-3 @[46rem]/briefing-board:grid-cols-[minmax(0,1.23fr)_minmax(0,1fr)] @[46rem]/briefing-board:grid-rows-[minmax(min-content,0.84fr)_minmax(min-content,1fr)] @[64rem]/briefing-board:grid-cols-[minmax(0,1.48fr)_minmax(0,1fr)] @[64rem]/briefing-board:gap-4"
      >
        <div
          data-pelago-briefing-slot="decisions"
          className="flex min-w-0 flex-col [&>*]:flex-1 @[46rem]/briefing-board:col-start-1 @[46rem]/briefing-board:row-start-1"
        >
          {decisions}
        </div>
        <div
          data-pelago-briefing-slot="recent-results"
          className="flex min-w-0 flex-col [&>*]:flex-1 @[46rem]/briefing-board:col-start-1 @[46rem]/briefing-board:row-start-2"
        >
          {recentResults}
        </div>
        <div
          data-pelago-briefing-slot="spend"
          className="flex min-w-0 flex-col [&>*]:flex-1 @[46rem]/briefing-board:col-start-2 @[46rem]/briefing-board:row-start-1 @[46rem]/briefing-board:row-span-2"
        >
          {spend}
        </div>
      </div>
    </div>
  )
}
