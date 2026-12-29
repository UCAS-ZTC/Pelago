// "What should an employee do for you regularly?": the examples to start from, and the words kept while the
// dialog is closed.
import type { Translate } from '@/i18n/use-translate'

const STORAGE_KEY_PREFIX = 'pelago.workflowRequest.v1:'

export function readWorkflowRequest(hostId: string): string {
  try {
    return window.sessionStorage.getItem(`${STORAGE_KEY_PREFIX}${hostId}`) ?? ''
  } catch {
    return ''
  }
}

export function keepWorkflowRequest(hostId: string, words: string): void {
  try {
    if (words) {
      window.sessionStorage.setItem(`${STORAGE_KEY_PREFIX}${hostId}`, words)
    } else {
      window.sessionStorage.removeItem(`${STORAGE_KEY_PREFIX}${hostId}`)
    }
  } catch {
    // Without storage the words last as long as the page.
  }
}

export type WorkflowExample = { id: string; label: string; words: string }

export function workflowExamples(t: Translate): WorkflowExample[] {
  return [
    {
      id: 'news',
      label: t('pelago.workflows.example.news', 'Daily industry news'),
      words: t(
        'pelago.workflows.example.newsWords',
        'Every workday at 9 in the morning, look up yesterday’s and today’s news about the coffee trade online. Pick the 3 most important items and write a report of at most 300 words as a Word file, with the link to each article. Then have somebody else check the links and the length. Nothing may be invented. Leave out social media posts.'
      )
    },
    {
      id: 'orders',
      label: t('pelago.workflows.example.orders', 'Daily orders, with my own tool'),
      words: t(
        'pelago.workflows.example.ordersWords',
        'Every evening at 9, use the tool I added to look up today’s orders. Work out how many items were sold and how much money came in, and write one line for the day into the register with the same tool. Then put a short summary with the three best-selling items on my home page. If the tool does not answer, tell me and do not guess any figures.'
      )
    },
    {
      id: 'replies',
      label: t('pelago.workflows.example.replies', 'Answer customers'),
      words: t(
        'pelago.workflows.example.repliesWords',
        'When I give you a message from a customer, first work out whether it is a question, a complaint or a repair. Then write a polite answer of at most 200 words in our name. If it is about a refund or compensation, show it to me first and finish it only after I agree. I start this myself each time.'
      )
    },
    {
      id: 'prices',
      label: t('pelago.workflows.example.prices', 'Monthly price check'),
      words: t(
        'pelago.workflows.example.pricesWords',
        'On the 1st of every month at 10, look up the prices of copy paper, printer ink and bin bags on the websites of our three usual suppliers. Put them side by side in an Excel table and mark the cheapest one. Only look, never order anything. If a website does not open, say so in the table.'
      )
    }
  ]
}
