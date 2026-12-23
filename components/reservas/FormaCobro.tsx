export type MedioCobro = 'link' | 'efectivo';

interface Props {
  valor: MedioCobro;
  onChange: (valor: MedioCobro) => void;
}

const OPCIONES: { valor: MedioCobro; titulo: string; detalle: string }[] = [
  {
    valor: 'link',
    titulo: 'Link de Mercado Pago',
    detalle: 'Queda pendiente 10 minutos y se arma el mensaje para copiar.',
  },
  {
    valor: 'efectivo',
    titulo: 'Efectivo en mostrador',
    detalle: 'Queda confirmada y se registra lo cobrado (seña o total) como pago aprobado.',
  },
];

export default function FormaCobro({ valor, onChange }: Props) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium text-gray-700">Forma de cobro</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {OPCIONES.map((o) => (
          <label
            key={o.valor}
            className={`p-3 border rounded cursor-pointer text-sm ${
              valor === o.valor ? 'border-blue-600 ring-2 ring-blue-200' : 'border-gray-300 hover:border-blue-400'
            }`}
          >
            <input
              type="radio"
              name="forma-cobro"
              className="mr-2"
              checked={valor === o.valor}
              onChange={() => onChange(o.valor)}
            />
            <span className="font-medium">{o.titulo}</span>
            <span className="block text-xs text-gray-500">{o.detalle}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
