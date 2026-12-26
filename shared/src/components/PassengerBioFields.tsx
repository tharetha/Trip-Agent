import type { PassengerAgeRange, PassengerGender } from "../services/bookings.service";

export interface PassengerBioValue {
  name: string;
  gender: PassengerGender;
  ageRange: PassengerAgeRange;
  hasInfant: boolean;
  healthNotes: string;
}

export function defaultPassengerBio(name = ""): PassengerBioValue {
  return {
    name,
    gender: "prefer_not_to_say",
    ageRange: "adult",
    hasInfant: false,
    healthNotes: "",
  };
}

interface PassengerBioFieldsProps {
  seatCode: string;
  isLead?: boolean;
  value: PassengerBioValue;
  onChange: (next: PassengerBioValue) => void;
  compact?: boolean;
}

export function PassengerBioFields({
  seatCode,
  isLead = false,
  value,
  onChange,
  compact = false,
}: PassengerBioFieldsProps) {
  const inputCls = compact
    ? "w-full rounded-xl border border-input bg-background px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary/30"
    : "w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30";

  return (
    <div className="rounded-xl border border-border/80 bg-muted/20 p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-foreground">
          Seat {seatCode} {isLead ? "· Lead passenger" : "· Co-passenger"}
        </span>
        <span className="text-[11px] text-muted-foreground">Bio & safety details</span>
      </div>

      {!isLead && (
        <input
          type="text"
          value={value.name}
          onChange={(e) => onChange({ ...value, name: e.target.value })}
          placeholder={`Full name for seat ${seatCode}`}
          className={inputCls}
        />
      )}

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Gender</label>
          <select
            value={value.gender}
            onChange={(e) => onChange({ ...value, gender: e.target.value as PassengerGender })}
            className={inputCls}
          >
            <option value="prefer_not_to_say">Prefer not to say</option>
            <option value="male">Male</option>
            <option value="female">Female</option>
            <option value="other">Other</option>
          </select>
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Age range</label>
          <select
            value={value.ageRange}
            onChange={(e) => onChange({ ...value, ageRange: e.target.value as PassengerAgeRange })}
            className={inputCls}
          >
            <option value="adult">Adult (18–59 yrs)</option>
            <option value="child_teen">Child / Teen (0–17 yrs · own seat)</option>
            <option value="senior">Senior (60+ yrs)</option>
          </select>
        </div>
      </div>

      <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
        <input
          type="checkbox"
          checked={value.hasInfant}
          onChange={(e) => onChange({ ...value, hasInfant: e.target.checked })}
          className="h-4 w-4 rounded border-input accent-primary"
        />
        <span>Travelling with infant (0–2 yrs, sits on parent&apos;s lap · no extra seat)</span>
      </label>

      <div>
        <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
          Health complications / medical notes (optional)
        </label>
        <input
          type="text"
          value={value.healthNotes}
          onChange={(e) => onChange({ ...value, healthNotes: e.target.value })}
          placeholder="e.g. Asthma, wheelchair assist, motion sickness"
          maxLength={240}
          className={inputCls}
        />
      </div>
    </div>
  );
}
