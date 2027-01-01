// What the rest of the window asks the home page to show.
import { createPendingRequest } from '@/lib/pending-request'

/** Back to the three cards, also from "Tasks & schedules", which is part of the same page. */
export const showHomeCardsRequest = createPendingRequest<Record<string, never>>()
