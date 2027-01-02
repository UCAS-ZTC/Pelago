// Opens the whole page of Model Routing Center; Settings holds only its list of services.
import { showPelagoPlace } from '@/pelago-shell/pelago-page-places'
import { openCompanyPage } from './open-company-page'

export function openModelRoutingCenter(): void {
  openCompanyPage(() => showPelagoPlace('models'))
}
