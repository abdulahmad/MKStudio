/**
 * Pieces every MKStudio tab shares: list rows, the details panel portal,
 * detail tables and keyboard handlers.
 */
import {
    createContext,
    type ReactNode,
    useContext,
    useEffect,
    useRef,
} from 'react';
import { createPortal } from 'react-dom';

/** The details panel element; stages portal their details into it. */
export const MetaTarget = createContext<HTMLElement | null>(null);

export function Item({
    name,
    sub,
    current,
    playing,
    onClick,
    onDoubleClick,
}: {
    name: string;
    sub?: string;
    current?: boolean;
    playing?: boolean;
    onClick: () => void;
    onDoubleClick?: () => void;
}) {
    const ref = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        if (current) ref.current?.scrollIntoView({ block: 'nearest' });
    }, [current]);
    return (
        <button
            ref={ref}
            type="button"
            className={`item${current ? ' is-current' : ''}${playing ? ' is-playing' : ''}`}
            onClick={onClick}
            onDoubleClick={onDoubleClick}
        >
            <span className="name">{name}</span>
            {sub && <span className="sub">{sub}</span>}
        </button>
    );
}

export function useKeys(handlers: Record<string, () => void>) {
    const ref = useRef(handlers);
    ref.current = handlers;
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (
                e.target instanceof HTMLInputElement ||
                e.target instanceof HTMLSelectElement
            )
                return;
            const h = ref.current[e.key];
            if (h) {
                e.preventDefault();
                h();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);
}

export function Meta({ children }: { children: ReactNode }) {
    const target = useContext(MetaTarget);
    return target ? createPortal(children, target) : null;
}

export function Detail({ rows }: { rows: [string, ReactNode][] }) {
    return (
        <dl className="detail">
            {rows.map(([k, v]) => (
                <div key={k} style={{ display: 'contents' }}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                </div>
            ))}
        </dl>
    );
}
