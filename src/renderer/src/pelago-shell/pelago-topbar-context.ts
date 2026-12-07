// Lightweight contexts exposing Company Desk shell mount, PelagoTopBar mount, and per-host org snapshots.
import { createContext, useContext } from 'react'
import type {
  PelagoDepartmentRecord,
  PelagoGroupMetaRecord
} from '../../../shared/ztc-bots/pelago-department-schema'

export type PelagoHostOrgContextValue = {
  departmentsByHost: ReadonlyMap<string, readonly PelagoDepartmentRecord[]>
  groupMetaByHost: ReadonlyMap<string, readonly PelagoGroupMetaRecord[]>
}

const EMPTY_DEPARTMENTS: readonly PelagoDepartmentRecord[] = []
const EMPTY_GROUP_META: readonly PelagoGroupMetaRecord[] = []
const EMPTY_ORG_VALUE: PelagoHostOrgContextValue = {
  departmentsByHost: new Map(),
  groupMetaByHost: new Map()
}

export const PelagoCompanyDeskMountedContext = createContext(false)
export const PelagoTopBarMountedContext = createContext(false)
export const PelagoHostOrgContext = createContext<PelagoHostOrgContextValue>(EMPTY_ORG_VALUE)

export function usePelagoCompanyDeskMounted(): boolean {
  return useContext(PelagoCompanyDeskMountedContext)
}

export function usePelagoTopBarMounted(): boolean {
  return useContext(PelagoTopBarMountedContext)
}

export function usePelagoHostDepartments(hostId: string): readonly PelagoDepartmentRecord[] {
  return useContext(PelagoHostOrgContext).departmentsByHost.get(hostId) ?? EMPTY_DEPARTMENTS
}

export function usePelagoHostGroupMeta(hostId: string): readonly PelagoGroupMetaRecord[] {
  return useContext(PelagoHostOrgContext).groupMetaByHost.get(hostId) ?? EMPTY_GROUP_META
}
