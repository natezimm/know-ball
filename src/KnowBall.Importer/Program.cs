using KnowBall.Application;
using KnowBall.Domain;
using KnowBall.Importer;
using KnowBall.Infrastructure;
using KnowBall.Infrastructure.Persistence;
using KnowBall.Infrastructure.Telemetry;

if (args.Contains("--simulate-numbers"))
{
    var path = GetArg(args, "--simulate-numbers");
    var start = GetArg(args, "--start");
    if (path is null || !DateOnly.TryParseExact(start, "yyyy-MM-dd", out var launch))
    { Console.Error.WriteLine("Usage: --simulate-numbers <approved.json> --start yyyy-MM-dd"); return 2; }
    try
    {
        using var doc = KnowBall.Application.Numbers.QuizCatalogue.Read(await File.ReadAllTextAsync(path));
        var report = KnowBall.Application.Numbers.QuizSchedule.Simulate(doc.RootElement, launch);
        Console.WriteLine(System.Text.Json.JsonSerializer.Serialize(report));
        return report.Shortage is null ? 0 : 1;
    }
    catch (Exception e) when (e is IOException or InvalidDataException or System.Text.Json.JsonException)
    { Console.Error.WriteLine(e.Message); return 1; }
}

// Offline preflight must run before host/database initialization.
if (args.Contains("--validate-numbers"))
{
    var path = GetArg(args, "--validate-numbers");
    if (path is null) { Console.Error.WriteLine("--validate-numbers requires a JSON file."); return 2; }
    try
    {
        using var catalogue = KnowBall.Application.Numbers.QuizCatalogue.Read(await File.ReadAllTextAsync(path));
        var errors = KnowBall.Application.Numbers.QuizCatalogue.Validate(catalogue.RootElement, args.Contains("--require-approved"));
        if (errors.Count != 0) { foreach (var error in errors) Console.Error.WriteLine(error); return 1; }
        Console.WriteLine($"Valid catalogue: {catalogue.RootElement.GetProperty("questions").GetArrayLength()} questions. No database writes.");
        return 0;
    }
    catch (Exception e) when (e is IOException or InvalidDataException or System.Text.Json.JsonException or UnauthorizedAccessException)
    { Console.Error.WriteLine(e.Message); return 1; }
}

// Usage:
//   dotnet run --project src/KnowBall.Importer                       → worker: runs nightly at Import:DailyAt
//   dotnet run --project src/KnowBall.Importer -- --once             → one run, then exit (0 = the roster import succeeded)
//   dotnet run --project src/KnowBall.Importer -- --once --source seed --no-history
//   dotnet run --project src/KnowBall.Importer -- --once --history   → reload the full player history first, due or not
//   dotnet run --project src/KnowBall.Importer -- --once --leagues nfl → only these leagues (default Import:Leagues, "nba,nfl,mlb,nhl")
//   dotnet run --project src/KnowBall.Importer -- --nightly          → what the worker does each night (import, then the
//                                                                      Numbers queue), once, then exit; run-nightly.sh calls it
var importNumbers = GetArg(args, "--import-numbers");
if (args.Contains("--import-numbers") && (string.IsNullOrWhiteSpace(importNumbers) || importNumbers.StartsWith("--")))
{ Console.Error.WriteLine("--import-numbers requires an approved JSON file."); return 2; }
var nightly = args.Contains("--nightly");
var once = args.Contains("--once") || nightly || importNumbers is not null;
var forceHistory = args.Contains("--history");
var sourceArg = GetArg(args, "--source");
var leaguesArg = GetArg(args, "--leagues");
var hostArgs = StripOwnArgs(args);

// Content root = the app folder, so appsettings.json is found no matter where it's started from.
var builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings { Args = hostArgs, ContentRootPath = AppContext.BaseDirectory });
if (sourceArg is not null) builder.Configuration["Import:Source"] = sourceArg;
if (leaguesArg is not null) builder.Configuration["Import:Leagues"] = leaguesArg;
if (args.Contains("--no-history")) builder.Configuration["Import:HistoryRefreshDays"] = "0";

builder.Services.AddApplication();
builder.Services.AddInfrastructure(builder.Configuration);
builder.Services.Configure<ImportOptions>(builder.Configuration.GetSection("Import"));
builder.Services.AddSingleton<ImportJob>();
builder.Services.AddSingleton<NumbersQueueJob>();
// The nightly run's import shows as one trace, its HTTP downloads and database work inside it.
builder.AddKnowBallTelemetry("know-ball-importer");

if (!once) builder.Services.AddHostedService<NightlyImportWorker>();

// Disposing the host on exit flushes any telemetry still waiting to be sent.
using var host = builder.Build();
// The one-shot runs below never start the host, so build the telemetry providers here; they would
// otherwise wait for a hosted service that never runs, and the night's trace would be lost.
TelemetrySetup.StartProviders(host.Services);
await DatabaseInitializer.InitializeAsync(host.Services);

if (importNumbers is not null)
{
    try
    {
        await using var scope = host.Services.CreateAsyncScope();
        var store = new NumbersContentStore(scope.ServiceProvider.GetRequiredService<TriviaDbContext>(), TimeProvider.System);
        var catalogue = await store.ImportAsync(await File.ReadAllTextAsync(importNumbers));
        Console.WriteLine($"Imported approved Numbers catalogue {catalogue.Id}.");
        return 0;
    }
    catch (Exception e) when (e is IOException or InvalidDataException or System.Text.Json.JsonException or UnauthorizedAccessException)
    { Console.Error.WriteLine(e.Message); return 1; }
}

if (nightly)
{
    // The same steps as NightlyImportWorker: a crashed import still lets the Numbers queue top up.
    var succeeded = false;
    try
    {
        var run = await host.Services.GetRequiredService<ImportJob>().RunAsync(CancellationToken.None, forceHistory);
        Console.WriteLine(ImportJob.Describe(run));
        succeeded = run.Status == ImportStatus.Succeeded;
    }
    catch (Exception e)
    {
        Console.Error.WriteLine($"Import job crashed: {e}");
    }
    await host.Services.GetRequiredService<NumbersQueueJob>().RunAsync(CancellationToken.None);
    return succeeded ? 0 : 1;
}

if (once)
{
    var run = await host.Services.GetRequiredService<ImportJob>().RunAsync(CancellationToken.None, forceHistory);
    Console.WriteLine(ImportJob.Describe(run));
    return run.Status == ImportStatus.Succeeded ? 0 : 1;
}

await host.RunAsync();
return 0;

static string? GetArg(string[] args, string name)
{
    for (var i = 0; i < args.Length; i++)
    {
        if (args[i] == name && i + 1 < args.Length) return args[i + 1];
        if (args[i].StartsWith(name + "=", StringComparison.Ordinal)) return args[i][(name.Length + 1)..];
    }
    return null;
}

// --once, --nightly, --source, --leagues, --history and --no-history are ours; everything else, such as --Import:DailyAt=03:00, goes to configuration.
static string[] StripOwnArgs(string[] args)
{
    var rest = new List<string>();
    for (var i = 0; i < args.Length; i++)
    {
        if (args[i].StartsWith("--import-numbers=", StringComparison.Ordinal)) continue;
        if (args[i] == "--import-numbers") { i++; continue; }
        if (args[i] is "--once" or "--nightly" or "--history" or "--no-history"
            || args[i].StartsWith("--source=", StringComparison.Ordinal) || args[i].StartsWith("--leagues=", StringComparison.Ordinal)) continue;
        if (args[i] is "--source" or "--leagues") { i++; continue; }
        rest.Add(args[i]);
    }
    return rest.ToArray();
}
