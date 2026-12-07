import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { ClipboardCheck, GraduationCap, FileText, ShieldAlert } from "lucide-react";
import { EdgeSidebar } from "@/components/mobile/EdgeSidebar";
import { FloatingDock } from "@/components/desktop/FloatingDock";
import { useCadets } from "../hooks/useCadets";
import { usePmtEvents } from "../hooks/usePmtEvents";
import { useAttendance } from "../hooks/useAttendance";
import { useTrainingObjectives } from "../hooks/useTrainingObjectives";
import { useCompletions } from "../hooks/useCompletions";
import { useAbsenceMemos } from "../hooks/useAbsenceMemos";
import { useDeviationMemos } from "../hooks/useDeviationMemos";
import { useAttendanceLink } from "../hooks/useAttendanceLink";
import { useAbsenceMemoAssignments } from "../hooks/useAbsenceMemoAssignments";
import { useAutoFailCompletions } from "../hooks/useAutoFailCompletions";
import { applyUnitScope, excludeCadre, excludeInactive, type TrainingObjectivesAccess, type UnitScope } from "../domain/access";
import { GMC_DEV_LEVELS, POC_DEV_LEVELS, DEV_LEVELS, type Flight, type Group } from "../domain/constants";
import { AccountabilityAnalyticsView } from "../screens/analytics/AccountabilityAnalyticsView";
import { TrainingObjectivesAnalyticsView } from "../screens/analytics/TrainingObjectivesAnalyticsView";
import { MemorandumsAnalyticsView } from "../screens/analytics/MemorandumsAnalyticsView";
import { DeviationsLogView } from "../screens/analytics/DeviationsLogView";
import { ALL_CADETS } from "../components/accountability/CadetFilterCombobox";
import type { DashboardNavIntent } from "../domain/dashboardNav";
import type { PermissionsConfig } from "../domain/types";

type Screen = "accountability" | "trainingObjectives" | "memorandums" | "deviations";

function AnimatedPanel({ children }: { children: React.ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease: "easeOut" }}>
      {children}
    </motion.div>
  );
}

interface Props {
  accountabilityAccess: boolean;
  trainingObjectivesAccess: TrainingObjectivesAccess;
  memoReviewAccess: boolean;
  memoReviewAbsenceAccess: boolean;
  unitScope: UnitScope;
  /** Set by a Cadre/SAE Dashboard tile/row click -- jumps to the Accountability sub-screen and pre-applies this cadet/group/flight filter, then `onConsumeInitialFilter` clears it. */
  initialAccountabilityFilter?: Extract<DashboardNavIntent, { kind: "accountabilityAnalytics" }>;
  onConsumeInitialFilter?: () => void;
  /** Memorandums Analytics' owner-based scoping (Section 2) needs to know who's looking. */
  userEmail: string | null | undefined;
  permissionsConfig: PermissionsConfig;
}

/** Consolidated hub-level Analytics tab (Section 6) -- replaces the old per-sub-app Analytics screens (Accountability's, Training Objectives') and Memo Review's History screen. */
export function AnalyticsApp({
  accountabilityAccess,
  trainingObjectivesAccess,
  memoReviewAccess,
  memoReviewAbsenceAccess,
  unitScope,
  initialAccountabilityFilter,
  onConsumeInitialFilter,
  userEmail,
  permissionsConfig,
}: Props) {
  const cadetsState = useCadets();
  const eventsState = usePmtEvents();
  const attendanceState = useAttendance();
  const catalogState = useTrainingObjectives();
  const completionsState = useCompletions();
  const absenceState = useAbsenceMemos();
  const deviationState = useDeviationMemos();
  const attendanceLink = useAttendanceLink();
  // Only pulled in for AccountabilityAnalyticsView's SAE direct-correction dialog (Section: master
  // table click-to-edit) -- reuses the exact same side-effect pipeline the Accountability screen's
  // own Save already runs, instead of a second implementation of "what setting a status does."
  const absenceMemoAssignmentsState = useAbsenceMemoAssignments();
  const { applyAbsenceNotPass } = useAutoFailCompletions();

  const first: Screen = accountabilityAccess ? "accountability" : trainingObjectivesAccess !== "none" ? "trainingObjectives" : "memorandums";
  const [screen, setScreen] = useState<Screen>(first);

  // Shared Flight/Group filter, lifted out of the 3 sub-views -- picking a unit on one sub-tab keeps
  // it selected when switching to another, instead of each view tracking its own independent filter.
  const [flightFilter, setFlightFilter] = useState<Flight | "All">(unitScope.kind === "flight" ? unitScope.flight : "All");
  const [groupFilter, setGroupFilter] = useState<Group | "All">(unitScope.kind === "group" ? unitScope.group : "All");
  const [cadetFilter, setCadetFilter] = useState<string>(ALL_CADETS);

  useEffect(() => {
    if (!initialAccountabilityFilter) return;
    setScreen("accountability");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialAccountabilityFilter]);

  // Cadre supervise, they're never a tracked subject (Section 4) -- excluded right alongside unit scoping.
  // An Inactive cadet is no longer tracked in Accountability/TO's Analytics either.
  const scopedCadets = useMemo(
    () => excludeInactive(excludeCadre(applyUnitScope(unitScope, cadetsState.cadets))),
    [unitScope, cadetsState.cadets]
  );
  // Memorandums Analytics is now unit-scoped too (Section A3 -- a Flight/Group Commander only sees their own unit's memos, same as Accountability/TO's), Cadre still never appear in its cadet lookup.
  // An Inactive cadet is excluded here too, same as scopedCadets -- filterByRosterScope (domain/memoAnalytics)
  // then drops any memo/deviation row whose cadet isn't in this roster at all, so an Inactive cadet's
  // old records never resurface in Memorandums Analytics or Deviation's Log either.
  const memoRoster = useMemo(() => excludeInactive(excludeCadre(applyUnitScope(unitScope, cadetsState.cadets))), [unitScope, cadetsState.cadets]);

  const toCadets = useMemo(() => {
    if (trainingObjectivesAccess === "poc") return scopedCadets.filter((c) => c.devLevel && (POC_DEV_LEVELS as readonly string[]).includes(c.devLevel));
    if (trainingObjectivesAccess === "gmc") return scopedCadets.filter((c) => c.devLevel && (GMC_DEV_LEVELS as readonly string[]).includes(c.devLevel));
    return scopedCadets;
  }, [trainingObjectivesAccess, scopedCadets]);
  const availableDevLevels = trainingObjectivesAccess === "poc" ? POC_DEV_LEVELS : trainingObjectivesAccess === "gmc" ? GMC_DEV_LEVELS : DEV_LEVELS;

  const dataLoading =
    cadetsState.loading ||
    eventsState.loading ||
    attendanceState.loading ||
    catalogState.loading ||
    completionsState.loading ||
    absenceState.loading ||
    deviationState.loading ||
    attendanceLink.loading ||
    absenceMemoAssignmentsState.loading;
  const loadError =
    cadetsState.error ||
    eventsState.error ||
    attendanceState.error ||
    catalogState.error ||
    completionsState.error ||
    absenceState.error ||
    deviationState.error ||
    attendanceLink.error ||
    absenceMemoAssignmentsState.error;

  // Shared between the phone off-canvas sidebar and the desktop floating dock so the two never drift apart.
  const navItems = [
    ...(accountabilityAccess ? [{ value: "accountability" as const, label: "Accountability", icon: ClipboardCheck }] : []),
    ...(trainingObjectivesAccess !== "none" ? [{ value: "trainingObjectives" as const, label: "Training Objectives", icon: GraduationCap }] : []),
    ...(memoReviewAccess ? [{ value: "memorandums" as const, label: "Memorandums", icon: FileText }] : []),
    ...(memoReviewAccess ? [{ value: "deviations" as const, label: "Deviation's Log", icon: ShieldAlert }] : []),
  ];

  return (
    <div className="flex h-full flex-col">
      <Tabs value={screen} onValueChange={(v) => setScreen(v as Screen)} className="flex flex-1 flex-col overflow-hidden">
        <EdgeSidebar title="Analytics" active={screen} onChange={(v) => setScreen(v)} items={navItems} />
        <FloatingDock orientation="vertical" ariaLabel="Analytics navigation" active={screen} onChange={(v) => setScreen(v)} items={navItems} />

        <main className="flex-1 overflow-auto p-3 sm:p-6 desktop:pl-24">
          {dataLoading ? (
            <div className="space-y-4">
              <div className="flex gap-4">
                <Skeleton className="h-24 w-full" />
                <Skeleton className="h-24 w-full" />
                <Skeleton className="h-24 w-full" />
                <Skeleton className="h-24 w-full" />
              </div>
              <Skeleton className="h-64 w-full" />
            </div>
          ) : loadError ? (
            <div className="flex h-full items-center justify-center">
              <span className="text-destructive">{loadError}</span>
            </div>
          ) : (
            <>
              {accountabilityAccess && (
                <TabsContent value="accountability">
                  <AnimatedPanel>
                    <AccountabilityAnalyticsView
                      roster={scopedCadets}
                      events={eventsState.events}
                      attendance={attendanceState.attendance}
                      absenceMemos={absenceState.memos}
                      unitScope={unitScope}
                      initialFilter={initialAccountabilityFilter}
                      onConsumeInitialFilter={onConsumeInitialFilter}
                      flightFilter={flightFilter}
                      onFlightFilterChange={setFlightFilter}
                      groupFilter={groupFilter}
                      onGroupFilterChange={setGroupFilter}
                      cadetFilter={cadetFilter}
                      onCadetFilterChange={setCadetFilter}
                      userEmail={userEmail}
                      permissionsConfig={permissionsConfig}
                      catalog={catalogState.catalog}
                      createAttendance={attendanceState.createAttendance}
                      updateAttendance={attendanceState.updateAttendance}
                      deleteAttendance={attendanceState.deleteAttendance}
                      applyAbsenceNotPass={applyAbsenceNotPass}
                      assignAbsenceMemo={absenceMemoAssignmentsState.assignAbsenceMemo}
                      retractAbsenceMemoAssignment={absenceMemoAssignmentsState.retractAssignment}
                      linkPreSubmittedAttendance={absenceMemoAssignmentsState.linkPreSubmittedAttendance}
                      discardOrphanedPreSubmission={absenceMemoAssignmentsState.discardOrphanedPreSubmission}
                      refetchAttendance={attendanceState.refetch}
                      refetchAbsenceMemoAssignments={absenceMemoAssignmentsState.refetch}
                    />
                  </AnimatedPanel>
                </TabsContent>
              )}
              {trainingObjectivesAccess !== "none" && (
                <TabsContent value="trainingObjectives">
                  <AnimatedPanel>
                    <TrainingObjectivesAnalyticsView
                      cadets={toCadets}
                      catalog={catalogState.catalog}
                      completions={completionsState.completions}
                      pmtEvents={eventsState.events}
                      availableDevLevels={availableDevLevels}
                      unitScope={unitScope}
                      flightFilter={flightFilter}
                      onFlightFilterChange={setFlightFilter}
                      groupFilter={groupFilter}
                      onGroupFilterChange={setGroupFilter}
                      cadetFilter={cadetFilter}
                      onCadetFilterChange={setCadetFilter}
                    />
                  </AnimatedPanel>
                </TabsContent>
              )}
              {memoReviewAccess && (
                <TabsContent value="memorandums">
                  <AnimatedPanel>
                    <MemorandumsAnalyticsView
                      roster={memoRoster}
                      fullRoster={cadetsState.cadets}
                      events={eventsState.events}
                      attendance={attendanceState.attendance}
                      absenceMemos={absenceState.memos}
                      deviationMemos={deviationState.memos}
                      showAbsence={memoReviewAbsenceAccess}
                      userEmail={userEmail}
                      permissionsConfig={permissionsConfig}
                      updateAbsenceMemo={absenceState.updateMemo}
                      updateDeviationMemo={deviationState.updateMemo}
                      applyMemoDecision={attendanceLink.applyMemoDecision}
                      unitScope={unitScope}
                      flightFilter={flightFilter}
                      onFlightFilterChange={setFlightFilter}
                      groupFilter={groupFilter}
                      onGroupFilterChange={setGroupFilter}
                      cadetFilter={cadetFilter}
                      onCadetFilterChange={setCadetFilter}
                    />
                  </AnimatedPanel>
                </TabsContent>
              )}
              {memoReviewAccess && (
                <TabsContent value="deviations">
                  <AnimatedPanel>
                    <DeviationsLogView
                      roster={memoRoster}
                      deviationMemos={deviationState.memos}
                      events={eventsState.events}
                      attendance={attendanceState.attendance}
                      catalog={catalogState.catalog}
                      completions={completionsState.completions}
                      permissionsConfig={permissionsConfig}
                      unitScope={unitScope}
                      flightFilter={flightFilter}
                      onFlightFilterChange={setFlightFilter}
                      groupFilter={groupFilter}
                      onGroupFilterChange={setGroupFilter}
                    />
                  </AnimatedPanel>
                </TabsContent>
              )}
            </>
          )}
        </main>
      </Tabs>
    </div>
  );
}
