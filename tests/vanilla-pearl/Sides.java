// Independent piston tests. Move an active observer on a slime branch,
// and replace the face beside a pane by another glass block in the same push.
import java.io.*;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.*;
import net.minecraft.core.registries.*;
import net.minecraft.server.level.*;
import net.minecraft.world.level.*;
import net.minecraft.world.level.block.*;
import static net.minecraft.world.level.block.state.properties.BlockStateProperties.*;

class Experiment implements AutoCloseable {
  final ServerLevel w;
  final PrintWriter out;
  int warm, age = -1;
  final BlockPos observer = new BlockPos(5,200,4), pane = new BlockPos(6,200,12);
  final BlockPos gate = new BlockPos(12,200,4), scaffold = new BlockPos(12,200,12);
  Experiment(ServerLevel world, String[] args) throws IOException {
    w = world;
    out = new PrintWriter("sides.tsv");
    w.setChunkForced(0,0,true);
    w.getChunk(0,0);
  }
  void put(BlockPos p, String spec) throws Exception {
    var registry = w.registryAccess().lookupOrThrow(Registries.BLOCK);
    var state = BlockStateParser.parseForBlock(registry, "minecraft:"+spec, false).blockState();
    w.setBlock(p, state, Block.UPDATE_KNOWN_SHAPE);
  }
  void install() throws Exception {
    try (var faces = new PrintWriter("faces.tsv")) {
      var registry = BuiltInRegistries.BLOCK;
      var bars = (IronBarsBlock)Blocks.IRON_BARS;
      var directions = new Direction[]{Direction.EAST,Direction.WEST,Direction.SOUTH,Direction.NORTH};
      for (var b : registry) {
        for (var state : b.getStateDefinition().getPossibleStates()) {
          int mask = state.isFaceSturdy(w,observer,Direction.UP) ? 16 : 0;
          for (int i=0; i<4; i++) {
            boolean sturdy = state.isFaceSturdy(w,observer,directions[i]);
            if (bars.attachsTo(state,sturdy)) mask |= 1 << i;
            if (sturdy) mask |= 32 << i;
          }
          var instrument = state.instrument();
          faces.println(state+" "+mask+" "+instrument.getSerializedName()+" "+instrument.worksAboveNoteBlock());
        }
      }
    }
    put(observer.south().west(), "piston[facing=east]");
    put(observer.south(), "slime_block");
    put(observer, "observer[facing=down]");
    put(observer.above(), "stone");
    put(observer.above(2), "redstone_wire");
    put(pane.north().west(2), "piston[facing=east]");
    put(pane.north().west(), "glass");
    put(pane.north(), "white_stained_glass");
    put(pane.north().west().above(), "note_block[instrument=hat]");
    put(pane.north().west().above(2), "observer[facing=down]");
    put(pane, "white_stained_glass_pane[north=true]");
    put(pane.above(), "observer[facing=down]");
    for (int i=1;i<=3;i++) {
      var p = gate.below(i);
      put(p.west(), "glass");
      put(p.east(), "glass");
      String height = i==1 ? "low" : "tall";
      put(p, "prismarine_wall[up=true,east="+height+",west="+height+"]");
    }
    put(gate, "cherry_fence_gate[facing=west]");
    put(gate.below(4), "observer[facing=up]");
    put(scaffold.below(2), "observer[facing=down]");
    put(scaffold.below(), "iron_trapdoor[half=top,facing=north]");
    put(scaffold.west().below(), "glass");
    put(scaffold.west(), "scaffolding[bottom=false,distance=0]");
    put(scaffold, "scaffolding[bottom=false,distance=0]");
    put(scaffold.above(), "observer[facing=down]");
    w.setBlockAndUpdate(scaffold.below(3), Blocks.STONE.defaultBlockState());
    w.setBlockAndUpdate(observer.below(), Blocks.STONE.defaultBlockState());
  }
  void sample() {
    out.println(age+" "+w.getBlockState(observer.above(2)).getValue(POWER)
      +" "+w.getBlockState(pane).getValue(NORTH)
      +" "+w.getBlockState(pane.above()).getValue(POWERED)
      +" "+w.getBlockState(gate.below(3)).getValue(UP)
      +" "+w.getBlockState(gate.below(4)).getValue(POWERED)
      +" "+w.getBlockState(scaffold).getValue(ScaffoldingBlock.DISTANCE)
      +" "+w.getBlockState(scaffold).getValue(ScaffoldingBlock.BOTTOM)
      +" "+w.getBlockState(scaffold.above()).getValue(POWERED)
      +" "+w.getBlockState(pane.north().west().above()).getValue(NoteBlock.INSTRUMENT).getSerializedName()
      +" "+w.getBlockState(pane.north().west().above(2)).getValue(POWERED));
  }
  void beforeTick() {
    if (age>=0) return;
    java.util.concurrent.locks.LockSupport.parkNanos(2_000_000);
    if (++warm>5000) throw new IllegalStateException("chunk loading timeout");
    if (warm<30 || !w.areEntitiesActuallyLoadedAndTicking(new ChunkPos(0,0))) return;
    try {
      install();
      age=0;
      sample();
    } catch (Exception ex) { throw new RuntimeException(ex); }
  }
  boolean step() {
    if (age<0) return false;
    if (++age==2) {
      w.setBlockAndUpdate(gate.east(), Blocks.REDSTONE_BLOCK.defaultBlockState());
      w.setBlockAndUpdate(observer.south().west(2), Blocks.REDSTONE_BLOCK.defaultBlockState());
      w.setBlockAndUpdate(pane.north().west(3), Blocks.REDSTONE_BLOCK.defaultBlockState());
    }
    if (age==6) w.setBlockAndUpdate(gate.east(), Blocks.AIR.defaultBlockState());
    sample();
    return age>=12;
  }
  boolean clockDuringTrial(){return false;}
  public void close(){out.close();}
}
