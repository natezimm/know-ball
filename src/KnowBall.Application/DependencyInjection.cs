using Microsoft.Extensions.DependencyInjection;
using KnowBall.Application.Games;
using KnowBall.Application.Games.BackOfTheCard;
using KnowBall.Application.Games.BornAndRaised;
using KnowBall.Application.Games.WhoHadMore;
using KnowBall.Application.Games.HomeField;
using KnowBall.Application.Games.BothBenches;
using KnowBall.Application.Games.CareerPath;
using KnowBall.Application.Games.DraftClass;
using KnowBall.Application.Games.ScoutingReport;
using KnowBall.Application.Games.LetterJacket;
using KnowBall.Application.Games.PassItOn;
using KnowBall.Application.Games.TeamPhoto;
using KnowBall.Application.Games.TrophyRoom;
using KnowBall.Application.Games.WrongLocker;
using KnowBall.Application.Import;
using KnowBall.Application.Players;

namespace KnowBall.Application;

public static class DependencyInjection
{
    public static IServiceCollection AddApplication(this IServiceCollection services)
    {
        services.AddSingleton(TimeProvider.System);
        services.AddScoped<PlayerImportService>();
        services.AddScoped<HistoryImportService>();
        services.AddScoped<CrosswalkImportService>();
        services.AddScoped<PlayerSearchService>();
        services.AddScoped<PuzzleLogoFiller>();
        services.AddSingleton(_ => LetterJacketWordBank.LoadEmbedded());
        services.AddScoped<LetterJacketGameService>();

        // What the games work out from a whole league, kept for the life of the process.
        services.AddSingleton<LeagueCache>();

        // The daily games, in the order the home page shows them.
        services.AddScoped<LetterJacketDailyGame>();
        services.AddScoped<IGame>(sp => sp.GetRequiredService<LetterJacketDailyGame>());
        services.AddScoped<ScoutingReportGame>();
        services.AddScoped<CareerPathGame>();
        services.AddScoped<BackOfTheCardGame>();
        services.AddScoped<TeamPhotoGame>();
        services.AddScoped<PassItOnGame>();
        services.AddScoped<TrophyRoomGame>();
        services.AddScoped<WrongLockerGame>();
        services.AddScoped<DraftClassGame>();
        services.AddScoped<IGame>(sp => sp.GetRequiredService<ScoutingReportGame>());
        services.AddScoped<IGame>(sp => sp.GetRequiredService<CareerPathGame>());
        services.AddScoped<IGame>(sp => sp.GetRequiredService<BackOfTheCardGame>());
        services.AddScoped<IGame>(sp => sp.GetRequiredService<TeamPhotoGame>());
        services.AddScoped<IGame>(sp => sp.GetRequiredService<PassItOnGame>());
        services.AddScoped<IGame>(sp => sp.GetRequiredService<TrophyRoomGame>());
        services.AddScoped<IGame>(sp => sp.GetRequiredService<WrongLockerGame>());
        services.AddScoped<IGame>(sp => sp.GetRequiredService<DraftClassGame>());
        services.AddScoped<BornAndRaisedGame>();
        services.AddScoped<IGame>(sp => sp.GetRequiredService<BornAndRaisedGame>());
        services.AddScoped<WhoHadMoreGame>();
        services.AddScoped<IGame>(sp => sp.GetRequiredService<WhoHadMoreGame>());
        // The venue list is read once, from the assembly.
        services.AddScoped<HomeFieldGame>(_ => new HomeFieldGame());
        services.AddScoped<IGame>(sp => sp.GetRequiredService<HomeFieldGame>());
        services.AddScoped<BothBenchesGame>();
        services.AddScoped<IGame>(sp => sp.GetRequiredService<BothBenchesGame>());
        services.AddSingleton<CrowdTotalsCache>();
        services.AddScoped<BothBenchesCrowd>();
        services.AddScoped<GameRegistry>();
        services.AddSingleton<PuzzleCalendar>();
        services.AddScoped<PuzzleScheduler>();
        services.AddScoped<GameService>();
        services.AddScoped<Warmup.SiteWarmup>();
        return services;
    }
}
