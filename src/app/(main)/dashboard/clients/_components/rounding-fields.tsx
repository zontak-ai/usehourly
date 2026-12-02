import { GuideLink } from "@/components/guide-link";
import { StopSlider } from "@/components/stop-slider";
import { NativeSelect } from "@/components/ui/native-select";

/** Uncontrolled selects: their values are read from the form's FormData on save. */
export function RoundingFields({ step, mode, min }: { step: number; mode: string; min: number }) {
  return (
    <fieldset className="grid gap-1.5">
      <legend className="flex items-center gap-1 font-medium text-sm">
        Round the time on invoices <GuideLink topic="invoice-rounding" label="rounding time on invoices" />
      </legend>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <span className="text-sm">Round to</span>
          <StopSlider
            name="roundStep"
            label="Round to"
            defaultValue={step}
            options={[
              { value: 0, label: "Off" },
              { value: 6, label: "6 min" },
              { value: 15, label: "15 min" },
              { value: 30, label: "30 min" },
            ]}
          />
        </div>
        <div className="grid gap-1.5">
          <span className="text-sm">At least, per entry</span>
          <StopSlider
            name="roundMin"
            label="Minimum per entry"
            defaultValue={min}
            options={[
              { value: 0, label: "None" },
              { value: 15, label: "15 min" },
              { value: 30, label: "30 min" },
              { value: 60, label: "1 h" },
            ]}
          />
        </div>
        <NativeSelect
          name="roundMode"
          aria-label="Round up or to the nearest"
          defaultValue={mode}
          className="sm:max-w-56"
        >
          <option value="up">Round up</option>
          <option value="nearest">Round to the nearest</option>
        </NativeSelect>
      </div>
      <p className="text-muted-foreground text-xs">
        Applies when you make an invoice, entry by entry. Your logged time never changes, and the invoice says what was
        rounded.
      </p>
    </fieldset>
  );
}
