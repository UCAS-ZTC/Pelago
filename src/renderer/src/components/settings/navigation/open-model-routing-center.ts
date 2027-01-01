// Opens the whole page of Model Routing Center; Settings holds only its list of services.
import { openCompanyPage } from './open-company-page'

export function openModelRoutingCenter(): void {
  openCompanyPage((store) => store.openZtcDashboardPage('shared', { sharedTab: 'models' }))
}
