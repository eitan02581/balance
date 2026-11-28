/** First-visit splash: sits above the (app) layout, which waits on the database before it can render. */
export default function Loading() {
  return (
    <div role="status" aria-label="טוען" className="fixed inset-0 grid place-items-center bg-background animate-in fade-in duration-300">
      <div className="flex flex-col items-center gap-5">
        <img src="/icon.svg" alt="" className="size-20 rounded-3xl shadow-card animate-[bounce_1.6s_ease-in-out_infinite] motion-reduce:animate-none" />
        <div className="text-2xl font-extrabold text-primary">Balance</div>
        <div className="flex gap-1.5">
          {[0, 150, 300].map((delay) => (
            <span
              key={delay}
              className="size-2 rounded-full bg-green animate-pulse"
              style={{ animationDelay: `${delay}ms` }}
            />
          ))}
        </div>
      </div>
    </div>
  )
}
