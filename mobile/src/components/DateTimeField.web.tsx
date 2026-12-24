import { createElement } from 'react';
import { Text, View } from 'react-native';

type Props = {
  label?: string;
  labelColor?: string;
  mode: 'date' | 'time';
  value: Date | null;
  onChange: (date: Date) => void;
  placeholder?: string;
  showIcon?: boolean;
};

const two = (n: number) => String(n).padStart(2, '0');

export function DateTimeField({ label, labelColor, mode, value, onChange }: Props) {
  let text = '';
  if (value) {
    text = mode === 'time'
      ? `${two(value.getHours())}:${two(value.getMinutes())}`
      : `${value.getFullYear()}-${two(value.getMonth() + 1)}-${two(value.getDate())}`;
  }

  return (
    <View>
      {label ? <Text style={{ color: labelColor, marginBottom: 6 }}>{label}</Text> : null}
      {createElement('input', {
        type: mode,
        defaultValue: text,
        'aria-label': label ?? (mode === 'time' ? 'Heure' : 'Date'),
        style: { padding: 14, fontSize: 16, borderRadius: 12, border: '1px solid #ccd', width: '100%', boxSizing: 'border-box' },
        onChange: (e: any) => {
          const parts = e.target.value.split(mode === 'time' ? ':' : '-').map(Number);
          if (!e.target.value) return;
          const d = new Date(value ?? new Date());
          if (mode === 'time') d.setHours(parts[0], parts[1], 0, 0);
          else if (parts[0] >= 1900) d.setFullYear(parts[0], parts[1] - 1, parts[2]);
          else return;
          onChange(d);
        },
      })}
    </View>
  );
}
