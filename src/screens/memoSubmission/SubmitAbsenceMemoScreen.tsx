import { useMemo, useState } from "react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { FileText, Send, CheckCircle2, Plus, Upload, CalendarClock } from "lucide-react";
import { SubmissionRequirementsDialog } from "../../components/SubmissionRequirementsDialog";
import { uploadMemoPdf } from "../../lib/storage";
import { flipAttendanceToPendingExcuse } from "../../lib/attendanceLink";
import { ABSENCE_AS_CLASSES, ABSENCE_REASONS, INSTRUCTOR_BY_AS_CLASS, effectiveAbsenceMemoDeadline } from "../../domain/constants";
import { asClassDateOptions } from "../../domain/attendance";
import { formatCadetName } from "../../domain/nameUtils";
import { shortDate, shortDateTime } from "../../domain/memoAnalytics";
import type { AbsenceAsClass, AbsenceReason } from "../../domain/constants";
import type { AbsenceMemo, PmtEvent, Cadet } from "../../domain/types";
import type { AbsenceMemoInput } from "../../hooks/useAbsenceMemos";

interface Props {
  cadet: Cadet;
  events: PmtEvent[];
  memos: AbsenceMemo[];
  createMemo: (input: AbsenceMemoInput) => Promise<AbsenceMemo>;
  updateMemo: (id: string, input: Partial<AbsenceMemoInput>) => Promise<void>;
  deleteMemo: (id: string) => Promise<void>;
}

const NONE = "__none__";

/** Shared between the always-visible sidebar and the pre-submit confirmation dialog (Section 18) -- one copy of the text. */
const REQUIREMENTS_LIST = (
  <ul className="list-disc space-y-2 pl-4">
    <li>The absence memorandum must explain the reason for the absence, and it must be redacted IAW DAFH 33-337, The Tongue &amp; Quill.</li>
    <li>
      The memorandum's MEMORANDUM FOR line must read "DET 756/OFC" for PMT absences, and/or "AS___ INSTRUCTOR" for AS class absences, as applicable,
      with the AS class code substituted into the respective line. If the memorandum is addressed to multiple offices, each subsequent office must
      be aligned under the first, as demonstrated in Chapter 14 of DAFH 33-337.
    </li>
    <li>
      The memorandum's FROM line must reflect the cadet's office symbol, as reflected in the latest Cadet Wing Organizational Chart (e.g., DET
      756/TRG), or the organizational symbol of your flight.
    </li>
    <li>The memorandum's SUBJECT line must read "Absence Memorandum".</li>
    <li>
      The second line of the memorandum's signature block must reflect the cadet's duty title as reflected in the latest Cadet Wing Organizational
      chart (e.g., Maintenance Group Commander), or flight membership, if the cadet does not currently hold a Cadet Wing Position (e.g., Alpha
      Flight Member).
    </li>
    <li>Medical documentation, if any, will be attached to the memorandum document -- but it may also be sent separately if preferred.</li>
    <li className="font-medium text-foreground">Should the aforementioned submission requirements not be met, the absence will not be excused.</li>
  </ul>
);

function eventLabel(events: PmtEvent[], id: string): string {
  const e = events.find((ev) => ev.id === id);
  if (!e) return "a PMT";
  return `${e.eventType} — ${e.title} (${shortDate(e.eventDate)})`;
}

/** History row text: a single covered PMT keeps the full eventLabel, but several at once (e.g. a
 * combined PT + D&C memo for one day) collapse to just the event types + the date -- the full
 * "TYPE — Title (date)" for each, comma-joined, was both unreadably long and what forced the row
 * to overflow the screen width on phone. */
function historyLabel(events: PmtEvent[], memo: AbsenceMemo): string {
  if (memo.pmtEventIds.length === 0) return `${memo.asClass} class`;
  if (memo.pmtEventIds.length === 1) return eventLabel(events, memo.pmtEventIds[0]);
  const matched = memo.pmtEventIds.map((id) => events.find((e) => e.id === id)).filter((e): e is PmtEvent => !!e);
  if (matched.length === 0) return "Multiple PMTs";
  const types = [...new Set(matched.map((e) => e.eventType))];
  return `${types.join(" + ")} - ${shortDate(matched[0].eventDate)}`;
}

export function SubmitAbsenceMemoScreen({ cadet, events, memos, createMemo, updateMemo, deleteMemo }: Props) {
  const cadetId = cadet.id;
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [addAsClass, setAddAsClass] = useState(false);
  const [asClassTw, setAsClassTw] = useState<string>(NONE);
  const [asClass, setAsClass] = useState<AbsenceAsClass | typeof NONE>(NONE);
  const [classDate, setClassDate] = useState("");
  const [medicalDocSent, setMedicalDocSent] = useState(false);
  const [file, setFile] = useState<File | undefined>();
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | undefined>();
  const [justSubmitted, setJustSubmitted] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const [resubmittingId, setResubmittingId] = useState<string | undefined>();
  const [resubmitFile, setResubmitFile] = useState<File | undefined>();
  const [resubmitBusy, setResubmitBusy] = useState(false);
  const [resubmitError, setResubmitError] = useState<string | undefined>();

  // Reporting an absence for a PMT that hasn't happened yet -- no Attendance record exists for it
  // yet, so there's nothing to auto-assign from. A separate flow from the checklist above, which
  // only ever lists absences Accountability has already recorded.
  const NO_TW = "__no_tw__";
  const [futureTw, setFutureTw] = useState<string>(NONE);
  const [futureSelectedIds, setFutureSelectedIds] = useState<Set<string>>(new Set());
  const [futureReason, setFutureReason] = useState<AbsenceReason | typeof NONE>(NONE);
  const [futureReasonOther, setFutureReasonOther] = useState("");
  // Section 3: the same "Add an AS-Class absence" mini-form as the current/immediate flow below,
  // just also offered here -- for reporting a future AS-Class session you already know you'll miss.
  const [futureAddAsClass, setFutureAddAsClass] = useState(false);
  const [futureAsClass, setFutureAsClass] = useState<AbsenceAsClass | typeof NONE>(NONE);
  const [futureClassDate, setFutureClassDate] = useState("");
  const [futureMedicalDocSent, setFutureMedicalDocSent] = useState(false);
  const [futureFile, setFutureFile] = useState<File | undefined>();
  const [futureSubmitting, setFutureSubmitting] = useState(false);
  const [futureSubmitError, setFutureSubmitError] = useState<string | undefined>();
  const [futureJustSubmitted, setFutureJustSubmitted] = useState(false);
  const [futureConfirmOpen, setFutureConfirmOpen] = useState(false);

  const myAssigned = useMemo(
    () => memos.filter((m) => m.cadetId === cadetId && m.status === "Assigned").sort((a, b) => (a.assignedAt ?? "").localeCompare(b.assignedAt ?? "")),
    [memos, cadetId]
  );
  const myReturned = useMemo(
    () => memos.filter((m) => m.cadetId === cadetId && m.status === "Returned").sort((a, b) => (b.reviewedAt ?? "").localeCompare(a.reviewedAt ?? "")),
    [memos, cadetId]
  );
  const myHistory = useMemo(
    () =>
      memos
        .filter((m) => m.cadetId === cadetId && (m.status === "Pending" || m.status === "Accepted" || m.status === "Rejected"))
        .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt)),
    [memos, cadetId]
  );

  // Every PMT this cadet already has a memo covering, in any status -- excluded from "upcoming" so
  // they can't pre-submit twice for the same future absence.
  const myCoveredPmtIds = useMemo(() => new Set(memos.filter((m) => m.cadetId === cadetId).flatMap((m) => m.pmtEventIds)), [memos, cadetId]);
  const upcomingEvents = useMemo(
    () =>
      events
        .filter((e) => new Date(e.eventDate).getTime() > Date.now() && !myCoveredPmtIds.has(e.id))
        .sort((a, b) => a.eventDate.localeCompare(b.eventDate)),
    [events, myCoveredPmtIds]
  );

  // TW-first cascading select (Section 3): pick a Training Week before any individual PMTs show up,
  // so a semester-long list of upcoming PMTs doesn't have to be scrolled through flat.
  const futureTwOptions = useMemo(() => {
    const weeks = new Set<number>();
    let hasNoTw = false;
    for (const e of upcomingEvents) {
      if (e.trainingWeek === undefined) hasNoTw = true;
      else weeks.add(e.trainingWeek);
    }
    const options = [...weeks].sort((a, b) => a - b).map((tw) => ({ value: String(tw), label: `TW ${tw}` }));
    if (hasNoTw) options.push({ value: NO_TW, label: "No TW" });
    return options;
  }, [upcomingEvents]);

  const futureEventsForTw = useMemo(() => {
    if (futureTw === NONE) return [];
    if (futureTw === NO_TW) return upcomingEvents.filter((e) => e.trainingWeek === undefined);
    return upcomingEvents.filter((e) => String(e.trainingWeek) === futureTw);
  }, [upcomingEvents, futureTw]);

  const toggleFutureSelected = (id: string) => {
    setFutureSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const resetFutureForm = () => {
    setFutureTw(NONE);
    setFutureSelectedIds(new Set());
    setFutureReason(NONE);
    setFutureReasonOther("");
    setFutureAddAsClass(false);
    setFutureAsClass(NONE);
    setFutureClassDate("");
    setFutureMedicalDocSent(false);
    setFutureFile(undefined);
  };

  // Future AS-Class absence: no TW picker of its own -- it reuses whichever TW the cadet already
  // picked above for the PMT-absence portion of this same form (futureTw/futureEventsForTw).
  const futureAsClassDateOptions = useMemo(
    () => (futureAsClass === NONE ? [] : asClassDateOptions(futureEventsForTw, futureAsClass as AbsenceAsClass)),
    [futureEventsForTw, futureAsClass]
  );
  const hasFutureClassInfo = futureAddAsClass && futureAsClass !== NONE && futureClassDate.trim();
  // Mirrors the immediate flow's `canSubmit` -- a future AS-Class absence can also be submitted
  // standalone (no PMT checked at all), not just as an add-on to a future PMT absence.
  const canSubmitFuture =
    (futureSelectedIds.size > 0 || hasFutureClassInfo) &&
    futureReason !== NONE &&
    (futureReason !== "Other" || futureReasonOther.trim()) &&
    !!futureFile;

  // Immediate AS-Class absence: it can be submitted standalone (no covered PMT selected at all), so
  // it needs its own TW picker -- built from every known TW on the calendar, not just upcoming ones,
  // since this flow is for a class that's already happened.
  const asClassTwOptions = useMemo(() => {
    const weeks = new Set<number>();
    for (const e of events) if (e.trainingWeek !== undefined) weeks.add(e.trainingWeek);
    return [...weeks].sort((a, b) => b - a).map((tw) => ({ value: String(tw), label: `TW ${tw}` }));
  }, [events]);
  const eventsForAsClassTw = useMemo(() => (asClassTw === NONE ? [] : events.filter((e) => String(e.trainingWeek) === asClassTw)), [events, asClassTw]);
  const asClassDateOpts = useMemo(
    () => (asClass === NONE ? [] : asClassDateOptions(eventsForAsClassTw, asClass as AbsenceAsClass)),
    [eventsForAsClassTw, asClass]
  );
  const hasClassInfo = addAsClass && asClass !== NONE && classDate.trim();
  const canSubmit = (selectedIds.size > 0 || hasClassInfo) && !!file;

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const resetForm = () => {
    setSelectedIds(new Set());
    setAddAsClass(false);
    setAsClassTw(NONE);
    setAsClass(NONE);
    setClassDate("");
    setMedicalDocSent(false);
    setFile(undefined);
  };

  const handleSubmit = async () => {
    const person = cadet;
    if (!canSubmit || !file) return;
    setSubmitting(true);
    setSubmitError(undefined);
    try {
      const covering = myAssigned.filter((m) => selectedIds.has(m.id));
      const pmtEventIds = covering.flatMap((m) => m.pmtEventIds);
      const attendanceIds = covering.flatMap((m) => m.attendanceIds);
      // Auto-filled from whichever covered PMT absence was recorded first -- an AS-Class-only
      // memo (no covered PMT) defaults to Academics, since that's what it always is.
      const reason = covering[0]?.reason ?? "Academics";
      const reasonOther = covering[0]?.reasonOther;

      // Section 2a: any covered PMT already past its own 72-hour deadline makes this whole
      // submission late -- auto-rejected on arrival rather than entering the normal Pending queue.
      const now = new Date();
      const late = covering.some((m) => {
        const event = events.find((e) => e.id === m.pmtEventIds[0]);
        return event ? now > effectiveAbsenceMemoDeadline(event.eventDate, event.eventType, m.deadlineOverrideAt) : false;
      });

      const uploaded = await uploadMemoPdf(file, "absenceMemos", person.id);

      await createMemo({
        cadetId: person.id,
        cadetName: formatCadetName(person),
        pmtEventIds,
        attendanceIds,
        assignedAt: undefined,
        asClass: hasClassInfo ? (asClass as AbsenceAsClass) : undefined,
        classDate: hasClassInfo ? classDate : undefined,
        instructor: hasClassInfo ? INSTRUCTOR_BY_AS_CLASS[asClass as AbsenceAsClass] : undefined,
        reason,
        reasonOther,
        medicalDocSent,
        pdfUrl: uploaded.url,
        pdfFileName: uploaded.fileName,
        status: late ? "Rejected" : "Pending",
        submittedAt: now.toISOString(),
        reviewedAt: late ? now.toISOString() : undefined,
        reviewedBy: late ? "C/Maj Cortes Garay" : undefined,
        reviewNotes: late ? "Automatically rejected -- submitted after the deadline." : "",
        returnReason: undefined,
        attendanceUpdatedAt: undefined,
        lateSubmission: late ? "late" : undefined,
        deadlineOverrideAt: undefined,
        lateCorrectionNote: undefined,
      });

      // The auto-assigned records this submission covers are now folded into the memo above --
      // remove them so they don't keep sitting there needing action.
      for (const m of covering) await deleteMemo(m.id);
      // A late (auto-rejected) submission never entered Pending, so the covered Attendance records
      // stay exactly as they were (Absent) -- no PE flip needed.
      if (!late && attendanceIds.length > 0) await flipAttendanceToPendingExcuse(attendanceIds);

      resetForm();
      setJustSubmitted(true);
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : "Failed to submit memo.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleFutureSubmit = async () => {
    const person = cadet;
    if (!canSubmitFuture || !futureFile) return;
    setFutureSubmitting(true);
    setFutureSubmitError(undefined);
    try {
      const pmtEventIds = [...futureSelectedIds];
      const uploaded = await uploadMemoPdf(futureFile, "absenceMemos", person.id);

      await createMemo({
        cadetId: person.id,
        cadetName: formatCadetName(person),
        pmtEventIds,
        // No Attendance record exists for a PMT that hasn't happened yet -- one "" placeholder per
        // covered PMT, parallel to pmtEventIds. Accountability fills the real id in (and promotes
        // the attendance straight to Pending Excuse) the moment that PMT actually happens and the
        // cadet is marked absent as expected.
        attendanceIds: pmtEventIds.map(() => ""),
        assignedAt: undefined,
        asClass: hasFutureClassInfo ? (futureAsClass as AbsenceAsClass) : undefined,
        classDate: hasFutureClassInfo ? futureClassDate : undefined,
        instructor: hasFutureClassInfo ? INSTRUCTOR_BY_AS_CLASS[futureAsClass as AbsenceAsClass] : undefined,
        reason: futureReason as AbsenceReason,
        reasonOther: futureReason === "Other" ? futureReasonOther.trim() : undefined,
        medicalDocSent: futureMedicalDocSent,
        pdfUrl: uploaded.url,
        pdfFileName: uploaded.fileName,
        status: "Pending",
        submittedAt: new Date().toISOString(),
        reviewedAt: undefined,
        reviewedBy: undefined,
        reviewNotes: "",
        returnReason: undefined,
        attendanceUpdatedAt: undefined,
        lateSubmission: undefined,
        deadlineOverrideAt: undefined,
        lateCorrectionNote: undefined,
      });

      resetFutureForm();
      setFutureJustSubmitted(true);
    } catch (e) {
      setFutureSubmitError(e instanceof Error ? e.message : "Failed to submit memo.");
    } finally {
      setFutureSubmitting(false);
    }
  };

  const handleResubmit = async (memo: AbsenceMemo) => {
    if (!resubmitFile) return;
    setResubmitBusy(true);
    setResubmitError(undefined);
    try {
      const uploaded = await uploadMemoPdf(resubmitFile, "absenceMemos", memo.cadetId);
      // Section 2a: a resubmit past the 48-hour Returned window is late too -- auto-rejected on
      // arrival instead of going back into the Pending queue.
      const now = new Date();
      const deadline = memo.reviewedAt ? new Date(new Date(memo.reviewedAt).getTime() + 48 * 3_600_000) : undefined;
      const late = deadline !== undefined && now > deadline;
      await updateMemo(memo.id, {
        pdfUrl: uploaded.url,
        pdfFileName: uploaded.fileName,
        status: late ? "Rejected" : "Pending",
        submittedAt: now.toISOString(),
        returnReason: undefined,
        lateSubmission: late ? "late" : undefined,
        ...(late
          ? { reviewedAt: now.toISOString(), reviewedBy: "C/Maj Cortes Garay", reviewNotes: "Automatically rejected -- resubmitted after the 48-hour deadline." }
          : {}),
      });
      setResubmittingId(undefined);
      setResubmitFile(undefined);
    } catch (e) {
      setResubmitError(e instanceof Error ? e.message : "Failed to resubmit.");
    } finally {
      setResubmitBusy(false);
    }
  };

  return (
    <div>
      {/* This screen's own nav label is icon-only on every screen size now (hover tooltip only), so the title shows inline here instead. */}
      <h2 className="mb-4 flex items-center gap-2 text-xl font-semibold">Absence Memo</h2>

      {justSubmitted && (
        <div className="mb-4 flex items-center gap-2 rounded-md border border-success/50 bg-success/10 p-3 text-sm text-success">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          Submitted. Cadre will review it and let you know if anything needs to be fixed.
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          {myReturned.length > 0 && (
            <Card className="border-warning/50">
              <CardHeader>
                <CardTitle className="text-warning-foreground">Returned -- needs fixing</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {myReturned.map((m) => (
                  <div key={m.id} className="rounded-md border border-input p-3">
                    <div className="mb-1 text-sm font-medium">
                      {m.pmtEventIds.length > 0 ? m.pmtEventIds.map((id) => eventLabel(events, id)).join(", ") : `${m.asClass} class absence`}
                    </div>
                    {m.returnReason && <p className="mb-2 text-sm text-muted-foreground">Reason: {m.returnReason}</p>}
                    {resubmittingId === m.id ? (
                      <div className="flex flex-wrap items-center gap-2">
                        {resubmitFile ? (
                          <span className="flex min-w-0 items-center gap-1.5 text-xs">
                            <span className="max-w-40 truncate">{resubmitFile.name}</span>
                            <Button type="button" variant="ghost" size="sm" className="h-6 shrink-0 px-1.5 text-xs" onClick={() => setResubmitFile(undefined)}>
                              Change
                            </Button>
                          </span>
                        ) : (
                          <input
                            type="file"
                            accept="application/pdf"
                            onChange={(e) => setResubmitFile(e.target.files?.[0])}
                            className="min-w-0 max-w-full flex-1 text-xs text-muted-foreground"
                          />
                        )}
                        <Button size="sm" disabled={!resubmitFile || resubmitBusy} onClick={() => handleResubmit(m)}>
                          {resubmitBusy ? "Uploading..." : "Resubmit"}
                        </Button>
                      </div>
                    ) : (
                      <Button size="sm" variant="secondary" onClick={() => setResubmittingId(m.id)}>
                        <Upload className="h-3.5 w-3.5" />
                        Attach corrected PDF
                      </Button>
                    )}
                  </div>
                ))}
                {resubmitError && <p className="text-sm text-destructive">{resubmitError}</p>}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>New Absence Memo</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <Label>Absences needing a memo</Label>
                {myAssigned.length === 0 ? (
                  <p className="rounded-md border border-input p-3 text-sm text-muted-foreground">Nothing on file here</p>
                ) : (
                  <div className="space-y-1.5 rounded-md border border-input p-2">
                    {myAssigned.map((m) => (
                      <label key={m.id} className="flex items-center gap-2 rounded px-1 py-1 text-sm hover:bg-accent">
                        <input type="checkbox" checked={selectedIds.has(m.id)} onChange={() => toggleSelected(m.id)} />
                        <span>
                          {m.pmtEventIds.map((id) => eventLabel(events, id)).join(", ")}
                          {m.deadlineOverrideAt && (
                            <span className="ml-1.5 text-xs text-destructive">(corrected -- due {shortDateTime(m.deadlineOverrideAt)})</span>
                          )}
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>

              {!addAsClass ? (
                <Button type="button" variant="outline" size="sm" onClick={() => setAddAsClass(true)}>
                  <Plus className="h-3.5 w-3.5" />
                  Add an AS-Class absence
                </Button>
              ) : (
                <div className="space-y-3 rounded-md border border-input p-3">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-medium">AS-Class absence</p>
                    <Button type="button" variant="ghost" size="sm" className="h-7" onClick={() => setAddAsClass(false)}>
                      Remove
                    </Button>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <Label>Training Week</Label>
                      <Select
                        value={asClassTw}
                        onValueChange={(v) => {
                          setAsClassTw(v);
                          setClassDate("");
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NONE}>Select</SelectItem>
                          {asClassTwOptions.map((o) => (
                            <SelectItem key={o.value} value={o.value}>
                              {o.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label>AS Class</Label>
                      <Select
                        value={asClass}
                        onValueChange={(v) => {
                          setAsClass(v as AbsenceAsClass | typeof NONE);
                          setClassDate("");
                        }}
                        disabled={asClassTw === NONE}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NONE}>Select</SelectItem>
                          {ABSENCE_AS_CLASSES.map((c) => (
                            <SelectItem key={c} value={c}>
                              {c}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label>Date of class</Label>
                      <Select value={classDate} onValueChange={setClassDate} disabled={asClass === NONE}>
                        <SelectTrigger>
                          <SelectValue placeholder="Select" />
                        </SelectTrigger>
                        <SelectContent>
                          {asClassDateOpts.map((o) => (
                            <SelectItem key={o.iso} value={o.iso}>
                              {o.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  {asClass !== NONE && (
                    <p className="text-sm text-muted-foreground">Instructor: {INSTRUCTOR_BY_AS_CLASS[asClass as AbsenceAsClass]}</p>
                  )}
                </div>
              )}

              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={medicalDocSent} onChange={(e) => setMedicalDocSent(e.target.checked)} />
                Medical documentation sent separately
              </label>

              <div className="space-y-1.5">
                <Label>Memorandum PDF</Label>
                {file ? (
                  <div className="flex items-center gap-2 rounded-md border border-input p-2 text-sm">
                    <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{file.name}</span>
                    <Button type="button" variant="ghost" size="sm" className="h-7 shrink-0" onClick={() => setFile(undefined)}>
                      Change
                    </Button>
                  </div>
                ) : (
                  <input
                    type="file"
                    accept="application/pdf"
                    onChange={(e) => setFile(e.target.files?.[0])}
                    className="block w-full text-sm text-muted-foreground"
                  />
                )}
              </div>

              {submitError && <p className="text-sm text-destructive">{submitError}</p>}
              <Button onClick={() => setConfirmOpen(true)} disabled={submitting || !canSubmit}>
                <Send className="h-3.5 w-3.5" />
                {submitting ? "Submitting..." : "Submit Memo"}
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>
                <CalendarClock className="h-4 w-4 text-primary" />
                Future PMT's
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {futureJustSubmitted && (
                <div className="flex items-center gap-2 rounded-md border border-success/50 bg-success/10 p-3 text-sm text-success">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  Submitted. This will be confirmed once cadre marks the absence for real.
                </div>
              )}

              <div className="space-y-1.5">
                <Label>Training Week</Label>
                {upcomingEvents.length === 0 ? (
                  <p className="rounded-md border border-input p-3 text-sm text-muted-foreground">
                    No upcoming PMTs on the calendar right now (or you've already reported everything scheduled).
                  </p>
                ) : (
                  <Select
                    value={futureTw}
                    onValueChange={(v) => {
                      setFutureTw(v);
                      setFutureSelectedIds(new Set());
                      setFutureClassDate("");
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select a Training Week" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Select</SelectItem>
                      {futureTwOptions.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>

              {futureTw !== NONE && (
                <div className="space-y-1.5">
                  <Label>PMTs in this Training Week</Label>
                  {futureEventsForTw.length === 0 ? (
                    <p className="rounded-md border border-input p-3 text-sm text-muted-foreground">No upcoming PMTs in this Training Week.</p>
                  ) : (
                    <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-md border border-input p-2">
                      {futureEventsForTw.map((e) => (
                        <label key={e.id} className="flex items-center gap-2 rounded px-1 py-1 text-sm hover:bg-accent">
                          <input type="checkbox" checked={futureSelectedIds.has(e.id)} onChange={() => toggleFutureSelected(e.id)} />
                          {eventLabel(events, e.id)}
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {!futureAddAsClass ? (
                <Button type="button" variant="outline" size="sm" onClick={() => setFutureAddAsClass(true)} disabled={futureTw === NONE}>
                  <Plus className="h-3.5 w-3.5" />
                  Add an AS-Class absence
                </Button>
              ) : futureTw === NONE ? (
                <p className="text-sm text-muted-foreground">Select a Training Week above first.</p>
              ) : (
                <div className="space-y-3 rounded-md border border-input p-3">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-medium">AS-Class absence -- {futureTwOptions.find((o) => o.value === futureTw)?.label}</p>
                    <Button type="button" variant="ghost" size="sm" className="h-7" onClick={() => setFutureAddAsClass(false)}>
                      Remove
                    </Button>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label>AS Class</Label>
                      <Select
                        value={futureAsClass}
                        onValueChange={(v) => {
                          setFutureAsClass(v as AbsenceAsClass | typeof NONE);
                          setFutureClassDate("");
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NONE}>Select</SelectItem>
                          {ABSENCE_AS_CLASSES.map((c) => (
                            <SelectItem key={c} value={c}>
                              {c}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label>Date of class</Label>
                      <Select value={futureClassDate} onValueChange={setFutureClassDate} disabled={futureAsClass === NONE}>
                        <SelectTrigger>
                          <SelectValue placeholder="Select" />
                        </SelectTrigger>
                        <SelectContent>
                          {futureAsClassDateOptions.map((o) => (
                            <SelectItem key={o.iso} value={o.iso}>
                              {o.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  {futureAsClass !== NONE && (
                    <p className="text-sm text-muted-foreground">Instructor: {INSTRUCTOR_BY_AS_CLASS[futureAsClass as AbsenceAsClass]}</p>
                  )}
                </div>
              )}

              <div className="space-y-1.5">
                <Label>Reason</Label>
                <Select value={futureReason} onValueChange={(v) => setFutureReason(v as AbsenceReason | typeof NONE)}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Select</SelectItem>
                    {ABSENCE_REASONS.map((r) => (
                      <SelectItem key={r} value={r}>
                        {r}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {futureReason === "Other" && (
                  <Input
                    value={futureReasonOther}
                    onChange={(e) => setFutureReasonOther(e.target.value)}
                    placeholder="Describe the reason"
                    className="mt-1.5"
                  />
                )}
              </div>

              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={futureMedicalDocSent} onChange={(e) => setFutureMedicalDocSent(e.target.checked)} />
                Medical documentation sent separately
              </label>

              <div className="space-y-1.5">
                <Label>Memorandum PDF</Label>
                {futureFile ? (
                  <div className="flex items-center gap-2 rounded-md border border-input p-2 text-sm">
                    <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{futureFile.name}</span>
                    <Button type="button" variant="ghost" size="sm" className="h-7 shrink-0" onClick={() => setFutureFile(undefined)}>
                      Change
                    </Button>
                  </div>
                ) : (
                  <input
                    type="file"
                    accept="application/pdf"
                    onChange={(e) => setFutureFile(e.target.files?.[0])}
                    className="block w-full text-sm text-muted-foreground"
                  />
                )}
              </div>

              {futureSubmitError && <p className="text-sm text-destructive">{futureSubmitError}</p>}
              <Button onClick={() => setFutureConfirmOpen(true)} disabled={futureSubmitting || !canSubmitFuture}>
                <Send className="h-3.5 w-3.5" />
                {futureSubmitting ? "Submitting..." : "Submit in advance"}
              </Button>
            </CardContent>
          </Card>

          {myHistory.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>History</CardTitle>
              </CardHeader>
              <CardContent className="space-y-1.5">
                {myHistory.map((m) => (
                  <div key={m.id} className="flex items-center justify-between gap-2 text-sm">
                    <span className="min-w-0 flex-1 truncate">{historyLabel(events, m)}</span>
                    <Badge
                      variant={m.status === "Accepted" ? "success" : m.status === "Rejected" ? "destructive" : "secondary"}
                      className="shrink-0"
                    >
                      {m.status}
                    </Badge>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>

        <Card className="h-fit">
          <CardHeader>
            <CardTitle>Memorandum requirements</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-muted-foreground">{REQUIREMENTS_LIST}</CardContent>
        </Card>
      </div>

      <SubmissionRequirementsDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        busy={submitting}
        requirements={REQUIREMENTS_LIST}
        onConfirm={async () => {
          await handleSubmit();
          setConfirmOpen(false);
        }}
      />
      <SubmissionRequirementsDialog
        open={futureConfirmOpen}
        onClose={() => setFutureConfirmOpen(false)}
        busy={futureSubmitting}
        requirements={REQUIREMENTS_LIST}
        intro={
          <>
            This is for a PMT that <strong>hasn't happened yet</strong> -- not for reporting an absence that already occurred. If you already missed
            a PMT, cancel this and use the "New Absence Memo" form instead.
          </>
        }
        onConfirm={async () => {
          await handleFutureSubmit();
          setFutureConfirmOpen(false);
        }}
      />
    </div>
  );
}
