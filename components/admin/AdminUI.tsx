"use client";

import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import {
  useId,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type Key,
  type MouseEvent,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import {
  modalBackdropMotionProps,
  modalPanelMotionProps,
} from "@/lib/spatial-motion";
import styles from "@/components/admin/AdminUI.module.css";

type AdminButtonVariant = "primary" | "secondary" | "danger" | "quiet";

export function AdminPageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className={styles.pageHeader}>
      <div className={styles.pageHeading}>
        {eyebrow && <p className={styles.eyebrow}>{eyebrow}</p>}
        <h1 className={styles.pageTitle}>{title}</h1>
        {description && <p className={styles.pageDescription}>{description}</p>}
      </div>
      {actions && <div className={styles.pageActions}>{actions}</div>}
    </header>
  );
}

export function AdminCard({
  children,
  title,
  description,
  actions,
  className = "",
}: {
  children: ReactNode;
  title?: string;
  description?: string;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <section className={`${styles.card} ${className}`}>
      {(title || description || actions) && (
        <header className={styles.cardHeader}>
          <div className={styles.cardHeading}>
            {title && <h2 className={styles.cardTitle}>{title}</h2>}
            {description && (
              <p className={styles.cardDescription}>{description}</p>
            )}
          </div>
          {actions && <div className={styles.cardActions}>{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function AdminStatCard({
  label,
  value,
  hint,
  icon,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  icon?: ReactNode;
}) {
  return (
    <article className={styles.statCard}>
      <div className={styles.statTop}>
        <p className={styles.statLabel}>{label}</p>
        {icon && <span className={styles.statIcon}>{icon}</span>}
      </div>
      <p className={styles.statValue}>{value}</p>
      {hint && <p className={styles.statHint}>{hint}</p>}
    </article>
  );
}

export function AdminBadge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "info" | "success" | "warning" | "danger";
}) {
  return (
    <span className={`${styles.badge} ${styles[`badge_${tone}`]}`}>
      {children}
    </span>
  );
}

export function AdminButton({
  children,
  variant = "secondary",
  className = "",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: AdminButtonVariant;
}) {
  return (
    <button
      className={`${styles.button} ${styles[`button_${variant}`]} ${className}`}
      type={type}
      {...props}
    >
      {children}
    </button>
  );
}

export function AdminLinkButton({
  children,
  href,
  variant = "secondary",
  className = "",
}: {
  children: ReactNode;
  href: string;
  variant?: AdminButtonVariant;
  className?: string;
}) {
  return (
    <Link
      className={`${styles.button} ${styles[`button_${variant}`]} ${className}`}
      href={href}
    >
      {children}
    </Link>
  );
}

export function AdminInput({
  className = "",
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={`${styles.input} ${className}`}
      {...props}
    />
  );
}

export function AdminSelect({
  children,
  className = "",
  ...props
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={`${styles.select} ${className}`} {...props}>
      {children}
    </select>
  );
}

export type AdminTableColumn<Row> = {
  key: string;
  label: string;
  render: (row: Row) => ReactNode;
  className?: string;
};

export function AdminTable<Row>({
  columns,
  rows,
  rowKey,
  minWidth = 680,
  empty,
}: {
  columns: readonly AdminTableColumn<Row>[];
  rows: readonly Row[];
  rowKey: (row: Row, index: number) => Key;
  minWidth?: number;
  empty?: ReactNode;
}) {
  if (rows.length === 0) {
    return (
      <div className={styles.tableEmpty}>
        {empty ?? <AdminEmptyState title="No records found" />}
      </div>
    );
  }

  return (
    <div className={styles.tableWrap}>
      <table className={styles.table} style={{ minWidth }}>
        <thead>
          <tr>
            {columns.map((column) => (
              <th className={column.className} key={column.key} scope="col">
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={rowKey(row, index)}>
              {columns.map((column) => (
                <td className={column.className} key={column.key}>
                  {column.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AdminLoadingState({
  title = "Loading",
  detail,
}: {
  title?: string;
  detail?: string;
}) {
  return (
    <div className={styles.state} role="status" aria-live="polite">
      <span className={styles.spinner} aria-hidden="true" />
      <span className={styles.stateTitle}>{title}</span>
      {detail && <span className={styles.stateDetail}>{detail}</span>}
    </div>
  );
}

export function AdminEmptyState({
  title,
  detail,
  action,
}: {
  title: string;
  detail?: string;
  action?: ReactNode;
}) {
  return (
    <div className={styles.state}>
      <span className={styles.emptyMark} aria-hidden="true">
        —
      </span>
      <span className={styles.stateTitle}>{title}</span>
      {detail && <span className={styles.stateDetail}>{detail}</span>}
      {action && <span className={styles.stateAction}>{action}</span>}
    </div>
  );
}

export function AdminErrorState({
  title = "Something went wrong",
  detail,
  action,
}: {
  title?: string;
  detail: string;
  action?: ReactNode;
}) {
  return (
    <div className={`${styles.state} ${styles.errorState}`} role="alert">
      <span className={styles.errorMark} aria-hidden="true">
        !
      </span>
      <span className={styles.stateTitle}>{title}</span>
      <span className={styles.stateDetail}>{detail}</span>
      {action && <span className={styles.stateAction}>{action}</span>}
    </div>
  );
}

export function AdminNotice({
  children,
  tone = "info",
}: {
  children: ReactNode;
  tone?: "info" | "success" | "warning" | "danger";
}) {
  return (
    <div className={`${styles.notice} ${styles[`notice_${tone}`]}`} role="status">
      {children}
    </div>
  );
}

export function AdminDialog({
  open,
  title,
  children,
  actions,
  onClose,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  actions?: ReactNode;
  onClose: () => void;
}) {
  const titleId = useId();

  function closeFromBackdrop(event: MouseEvent<HTMLDivElement>) {
    if (event.target === event.currentTarget) onClose();
  }

  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          className={styles.dialogBackdrop}
          onClick={closeFromBackdrop}
          onKeyDown={(event) => {
            if (event.key === "Escape") onClose();
          }}
          {...modalBackdropMotionProps}
        >
          <motion.section
            aria-labelledby={titleId}
            aria-modal="true"
            className={styles.dialog}
            role="dialog"
            {...modalPanelMotionProps}
          >
            <header className={styles.dialogHeader}>
              <h2 className={styles.cardTitle} id={titleId}>
                {title}
              </h2>
              <AdminButton
                aria-label="Close dialog"
                className={styles.dialogClose}
                onClick={onClose}
                variant="quiet"
              >
                ×
              </AdminButton>
            </header>
            <div className={styles.dialogBody}>{children}</div>
            {actions && (
              <footer className={styles.dialogActions}>{actions}</footer>
            )}
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
