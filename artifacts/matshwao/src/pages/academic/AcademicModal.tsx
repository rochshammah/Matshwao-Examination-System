import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";

export function AcademicModal({
  title,
  description,
  onClose,
  children,
}: {
  title: string;
  description: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="modal-card academic-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="academic-modal-title"
      >
        <div className="modal-top">
          <div>
            <span className="eyebrow">SCHOOL CONFIGURATION</span>
            <h2 id="academic-modal-title">{title}</h2>
            <p>{description}</p>
          </div>
          <button
            className="icon-button"
            type="button"
            aria-label="Close dialog"
            onClick={onClose}
          >
            <X size={17} />
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}

export function FieldError({ children }: { children: ReactNode }) {
  return <p className="academic-field-error" role="alert">{children}</p>;
}
