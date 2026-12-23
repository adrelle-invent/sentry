import { FileQuestion, FileWarning } from "lucide-react";
import { isRouteErrorResponse, useRouteError } from "react-router-dom";
import RecoveryPage from "./RecoveryPage";

export default function RouteFallback() {
  const error = useRouteError();
  if (error == null || (isRouteErrorResponse(error) && error.status === 404)) {
    return (
      <RecoveryPage icon={FileQuestion} label="Error 404" title="Page not found">
        This page may have moved or the link may be incorrect. Check the address and try again.
      </RecoveryPage>
    );
  }
  return (
    <RecoveryPage
      icon={FileWarning}
      label="Page unavailable"
      title="This page couldn’t load"
      retryLabel="Reload page"
      retry={() => window.location.reload()}
    >
      Reload the page to try again. If the problem continues, try opening it from the home page.
    </RecoveryPage>
  );
}
