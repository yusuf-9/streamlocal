import type { Notice } from "@/common/models/notice";

type Props = {
  notice: Notice;
};

export default function NoticeCard({ notice }: Props) {
  return (
    <div className="notice-card" role="alert">
      <strong>{notice.title}</strong>
      <span>{notice.detail}</span>
    </div>
  );
}
